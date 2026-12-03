/**
 * KaziPulse Backend API — Paystack Incoming Collections + Task Credits + Processing-Only Payout Queue
 * -----------------------------------------------------------------------------------------------
 * Quick Start:
 *   1. npm init -y
 *   2. npm install express cors helmet dotenv better-sqlite3
 *   3. Set environment variables (or create a .env file):
 *        PORT=4000
 *        PAYSTACK_SECRET_KEY=sk_test_your_secret_key_here
 *        PAYSTACK_PUBLIC_KEY=pk_test_your_public_key_here
 *        ADMIN_API_KEY=change-this-admin-secret-key
 *   4. node server.js
 *
 * Architecture Highlights:
 *   - Paystack is used EXCLUSIVELY to receive incoming credit top-ups (KES).
 *   - Verifies Paystack transactions both via server-side `/verify/:reference` AND HMAC-SHA512 `/webhook`.
 *   - Prevents double-crediting via idempotent `paystack_transactions` reference tracking.
 *   - Enforces Task Credit economics: 1 Credit = $0.04 (KES 5.20 at $1 = KES 130), 6 bonus credits on signup,
 *     2 credits deducted per task unlock, and 50 / 100 (-10%) / 200 (-20%) credit bundles.
 *   - Payout requests deduct from `wallet_kes` and stay strictly in `Processing` status so you can
 *     export a CSV batch and settle externally from your separate payout platform.
 */

require('dotenv').config();
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const Database = require('better-sqlite3');

const app = express();

// ============================================================================
// 1. CONFIGURATION & BUSINESS CONSTANTS
// ============================================================================
const PORT = Number(process.env.PORT || 4000);
const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY || 'sk_test_replace_with_your_paystack_secret';
const PAYSTACK_PUBLIC_KEY = process.env.PAYSTACK_PUBLIC_KEY || 'pk_test_replace_with_your_paystack_public';
const ADMIN_API_KEY = process.env.ADMIN_API_KEY || 'kazipulse-admin-secret-2026';

const KES_PER_USD = 130;
const CREDIT_PRICE_USD = 0.04;
const MIN_CREDIT_DEPOSIT = 50;
const INITIAL_BONUS_CREDITS = 6;
const CREDITS_PER_TASK_UNLOCK = 2;
const MIN_QA_WORDS = 70;
const MIN_WITHDRAWAL_KES = 100;

// ============================================================================
// 2. DATABASE INITIALIZATION (SQLite with WAL mode & ACID transactions)
// ============================================================================
const db = new Database('./kazipulse.db');
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    mpesa_phone TEXT NOT NULL,
    county TEXT DEFAULT 'Nairobi County',
    domain TEXT DEFAULT 'NLP & Swahili QA',
    role TEXT NOT NULL DEFAULT 'worker', -- worker | moderator | admin
    permissions_json TEXT NOT NULL DEFAULT '["tasks:work","credits:buy","payouts:request"]',
    account_status TEXT NOT NULL DEFAULT 'active', -- active | suspended | banned
    status_reason TEXT DEFAULT NULL,
    suspended_until TEXT DEFAULT NULL,
    balance_status TEXT NOT NULL DEFAULT 'authenticated', -- authenticated | suspended | under_review
    balance_hold_reason TEXT DEFAULT NULL,
    warning_count INTEGER NOT NULL DEFAULT 0,
    credit_balance INTEGER NOT NULL DEFAULT ${INITIAL_BONUS_CREDITS},
    wallet_kes REAL NOT NULL DEFAULT 0.00,
    referral_code TEXT NOT NULL UNIQUE,
    referred_by TEXT DEFAULT NULL,
    referral_earned_usd REAL NOT NULL DEFAULT 0.00,
    last_login_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS user_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    alert_type TEXT NOT NULL, -- warning | suspension | ban | balance_hold | info
    severity TEXT NOT NULL DEFAULT 'medium', -- low | medium | high | critical
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    issued_by TEXT NOT NULL DEFAULT 'admin',
    acknowledged_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor TEXT NOT NULL DEFAULT 'super_admin',
    target_user_id INTEGER DEFAULT NULL,
    action TEXT NOT NULL,
    details_json TEXT DEFAULT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS task_unlocks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    task_code TEXT NOT NULL,
    credits_spent INTEGER NOT NULL DEFAULT ${CREDITS_PER_TASK_UNLOCK},
    unlocked_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, task_code),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS task_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    task_code TEXT NOT NULL,
    task_title TEXT NOT NULL,
    domain TEXT NOT NULL,
    selected_option TEXT NOT NULL,
    written_justification TEXT NOT NULL,
    word_count INTEGER NOT NULL,
    payout_kes REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'Credited',
    submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, task_code),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS paystack_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reference TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL,
    credits_purchased INTEGER NOT NULL,
    discount_percent INTEGER NOT NULL DEFAULT 0,
    amount_usd REAL NOT NULL,
    amount_kes REAL NOT NULL,
    amount_subunits INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', -- pending | success | failed
    channel TEXT DEFAULT NULL,
    paid_at TEXT DEFAULT NULL,
    raw_payload TEXT DEFAULT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS payout_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    mpesa_phone TEXT NOT NULL,
    amount_kes REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'Processing', -- Strictly 'Processing' for external settlement
    external_batch_note TEXT DEFAULT NULL,
    requested_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

// ============================================================================
// 3. MIDDLEWARE (Capture rawBody for Paystack HMAC-SHA512 Signature Verification)
// ============================================================================
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.tailwindcss.com', 'https://js.paystack.co'],
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://paystack.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        connectSrc: ["'self'", 'https://api.paystack.co'],
        frameSrc: ["'self'", 'https://checkout.paystack.com'],
        formAction: ["'self'", 'https://api.paystack.co', 'https://checkout.paystack.com']
      }
    }
  })
);
app.use(cors());
app.use(
  express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    }
  })
);

function requireAdmin(req, res, next) {
  const key = req.headers['x-admin-key'];
  if (!key || key !== ADMIN_API_KEY) {
    return res.status(401).json({ ok: false, error: 'Unauthorized: invalid x-admin-key header.' });
  }
  req.adminActor = String(req.headers['x-admin-actor'] || 'super_admin').trim();
  next();
}

const DEFAULT_WORKER_PERMISSIONS = [
  'tasks:work',
  'credits:buy',
  'payouts:request',
  'referrals:share'
];

const KNOWN_PERMISSIONS = [
  'tasks:work',
  'tasks:priority_batches',
  'credits:buy',
  'payouts:request',
  'referrals:share',
  'qa:review_submissions',
  'admin:manage_users',
  'admin:manage_balances'
];

function parsePermissions(rawJson) {
  try {
    const parsed = JSON.parse(rawJson || '[]');
    return Array.isArray(parsed) ? parsed : [...DEFAULT_WORKER_PERMISSIONS];
  } catch {
    return [...DEFAULT_WORKER_PERMISSIONS];
  }
}

function logAdminAction(actor, targetUserId, action, detailsObj = {}) {
  db.prepare(`
    INSERT INTO admin_audit_logs (actor, target_user_id, action, details_json)
    VALUES (?, ?, ?, ?)
  `).run(actor || 'super_admin', targetUserId || null, action, JSON.stringify(detailsObj));
}

function createUserAlert(userId, { alertType, severity = 'medium', title, message, issuedBy = 'admin' }) {
  const info = db.prepare(`
    INSERT INTO user_alerts (user_id, alert_type, severity, title, message, issued_by)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(userId, alertType, severity, title, message, issuedBy);
  return db.prepare('SELECT * FROM user_alerts WHERE id = ?').get(info.lastInsertRowid);
}

function formatUserResponse(userRow) {
  if (!userRow) return null;
  const { permissions_json, ...rest } = userRow;
  return {
    ...rest,
    permissions: parsePermissions(permissions_json)
  };
}

/**
 * Evaluates whether a user is banned, currently suspended, has a frozen balance,
 * or lacks a required permission before allowing login or protected actions.
 */
function evaluateUserAccess(user, options = {}) {
  if (!user) {
    return { allowed: false, status: 404, code: 'USER_NOT_FOUND', error: 'User account not found.' };
  }

  // 1. Permanent Ban Check — blocks login and every API action
  if (user.account_status === 'banned') {
    return {
      allowed: false,
      status: 403,
      code: 'ACCOUNT_BANNED',
      error: 'This account has been permanently banned and cannot log in or access KaziPulse.',
      reason: user.status_reason || 'Violation of KaziPulse QA & Platform Terms.'
    };
  }

  // 2. Temporary / Indefinite Suspension Check (auto-lifts if `suspended_until` has passed)
  if (user.account_status === 'suspended') {
    if (user.suspended_until && new Date(user.suspended_until).getTime() <= Date.now()) {
      db.prepare(`
        UPDATE users
        SET account_status = 'active', status_reason = NULL, suspended_until = NULL
        WHERE id = ?
      `).run(user.id);
      user.account_status = 'active';
      user.status_reason = null;
      user.suspended_until = null;
    } else if (!options.allowSuspendedRead) {
      return {
        allowed: false,
        status: 403,
        code: 'ACCOUNT_SUSPENDED',
        error: 'Your account is currently suspended.',
        reason: user.status_reason || 'Account under administrative suspension.',
        suspendedUntil: user.suspended_until
      };
    }
  }

  // 3. Balance Authentication / Freeze Check (for payouts or wallet debits)
  if (options.requireAuthenticatedBalance && user.balance_status !== 'authenticated') {
    return {
      allowed: false,
      status: 423,
      code: 'BALANCE_SUSPENDED',
      error: `Your KES wallet balance is currently '${user.balance_status}' and cannot process payouts.`,
      balanceStatus: user.balance_status,
      reason: user.balance_hold_reason || 'Pending administrative balance authentication.'
    };
  }

  // 4. Granular Permission Check
  if (options.requiredPermission) {
    const perms = parsePermissions(user.permissions_json);
    if (!perms.includes(options.requiredPermission)) {
      return {
        allowed: false,
        status: 403,
        code: 'PERMISSION_REVOKED',
        error: `Missing required permission: '${options.requiredPermission}'.`
      };
    }
  }

  return { allowed: true };
}

// ============================================================================
// 4. HELPER FUNCTIONS (Pricing, Discounts, Phone Validation, Idempotent Credit)
// ============================================================================
function calculateCreditBundlePricing(credits) {
  const qty = Math.floor(Number(credits));
  if (!Number.isFinite(qty) || qty < MIN_CREDIT_DEPOSIT) {
    throw new Error(`Minimum credit purchase is ${MIN_CREDIT_DEPOSIT} credits.`);
  }
  let discountPercent = 0;
  if (qty >= 200) discountPercent = 20;
  else if (qty >= 100) discountPercent = 10;

  const baseUSD = qty * CREDIT_PRICE_USD;
  const amountUSD = Number((baseUSD * (1 - discountPercent / 100)).toFixed(2));
  const amountKES = Number((amountUSD * KES_PER_USD).toFixed(2));
  const amountSubunits = Math.round(amountKES * 100); // Paystack KES subunits (kobo/cents)

  return {
    credits: qty,
    discountPercent,
    amountUSD,
    amountKES,
    amountSubunits
  };
}

function normalizeKenyanPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!/^(?:254|0)?[17]\d{8}$/.test(digits)) {
    return null;
  }
  if (digits.startsWith('254')) return `+${digits}`;
  if (digits.startsWith('0')) return `+254${digits.slice(1)}`;
  return `+254${digits}`;
}

function countWords(text) {
  const cleaned = String(text || '').trim();
  return cleaned ? cleaned.split(/\s+/).filter(Boolean).length : 0;
}

const fulfillPaystackDepositTx = db.transaction((reference, channel, payload) => {
  const transaction = db.prepare('SELECT * FROM paystack_transactions WHERE reference = ?').get(reference);
  if (!transaction) {
    throw new Error('Unknown transaction reference.');
  }

  const getUser = () =>
    db.prepare('SELECT id, email, full_name, credit_balance, wallet_kes FROM users WHERE id = ?').get(transaction.user_id);

  if (transaction.status === 'success') {
    const user = getUser();
    if (!user) throw new Error('Transaction user no longer exists.');
    return { alreadyProcessed: true, user };
  }
  if (transaction.status !== 'pending') {
    throw new Error(`Transaction cannot be fulfilled from status '${transaction.status}'.`);
  }

  const amount = Number(payload && payload.amount);
  if (
    !payload ||
    payload.reference !== reference ||
    payload.status !== 'success' ||
    payload.currency !== 'KES' ||
    !Number.isSafeInteger(amount) ||
    amount < transaction.amount_subunits
  ) {
    throw new Error('Paystack transaction details do not match the pending credit purchase.');
  }

  const paymentChannel = typeof channel === 'string' ? channel : null;
  const auditPayload = JSON.stringify({
    reference,
    status: payload.status,
    currency: payload.currency,
    amount,
    channel: paymentChannel,
    transactionId: payload.id || null,
    paidAt: payload.paid_at || null
  });
  const updateTransaction = db.prepare(`
    UPDATE paystack_transactions
    SET status = 'success', channel = ?, paid_at = datetime('now'), raw_payload = ?
    WHERE id = ? AND status = 'pending'
  `).run(paymentChannel, auditPayload, transaction.id);

  if (updateTransaction.changes !== 1) {
    throw new Error('Pending Paystack transaction could not be updated.');
  }

  const updateUser = db.prepare(`
    UPDATE users
    SET credit_balance = credit_balance + ?
    WHERE id = ?
  `).run(transaction.credits_purchased, transaction.user_id);
  if (updateUser.changes !== 1) {
    throw new Error('Transaction user no longer exists.');
  }

  const user = getUser();
  return { alreadyProcessed: false, user };
}).immediate;

/**
 * Register or login to a freelancer account (grants 6 bonus credits on new signup).
 * Strictly blocks banned accounts from logging in.
 */
app.post('/api/users/register', (req, res) => {
  try {
    const { email, fullName, mpesaPhone, county, domain, referralCodeUsed } = req.body || {};
    if (!email) {
      return res.status(400).json({ ok: false, error: 'email is required.' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(normalizedEmail);

    if (existing) {
      // Banned users cannot log in; suspended users receive suspension status & alerts
      const access = evaluateUserAccess(existing, { allowSuspendedRead: false });
      if (!access.allowed) {
        const unreadAlerts = db
          .prepare('SELECT * FROM user_alerts WHERE user_id = ? ORDER BY id DESC LIMIT 10')
          .all(existing.id);
        return res.status(access.status).json({
          ok: false,
          code: access.code,
          error: access.error,
          reason: access.reason,
          suspendedUntil: access.suspendedUntil || null,
          alerts: unreadAlerts
        });
      }

      db.prepare(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`).run(existing.id);
      const refreshed = db.prepare('SELECT * FROM users WHERE id = ?').get(existing.id);
      const unlocks = db.prepare('SELECT task_code FROM task_unlocks WHERE user_id = ?').all(existing.id).map((r) => r.task_code);
      const alerts = db.prepare('SELECT * FROM user_alerts WHERE user_id = ? AND acknowledged_at IS NULL ORDER BY id DESC').all(existing.id);

      return res.json({
        ok: true,
        isNew: false,
        user: formatUserResponse(refreshed),
        unlockedTaskCodes: unlocks,
        unreadAlerts: alerts
      });
    }

    if (!fullName || !mpesaPhone) {
      return res.status(400).json({ ok: false, error: 'fullName and mpesaPhone are required for new registration.' });
    }

    const normalizedPhone = normalizeKenyanPhone(mpesaPhone);
    if (!normalizedPhone) {
      return res.status(400).json({ ok: false, error: 'Invalid Kenyan +254 mobile number.' });
    }

    const firstToken = normalizedEmail.split('@')[0].replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 6) || 'USER';
    const generatedRefCode = `KP-${firstToken}${Math.floor(100 + Math.random() * 900)}`;

    const info = db.prepare(`
      INSERT INTO users (
        email, full_name, mpesa_phone, county, domain, role, permissions_json,
        account_status, balance_status, credit_balance, wallet_kes, referral_code, referred_by, last_login_at
      )
      VALUES (?, ?, ?, ?, ?, 'worker', ?, 'active', 'authenticated', ?, 0.00, ?, ?, datetime('now'))
    `).run(
      normalizedEmail,
      String(fullName).trim(),
      normalizedPhone,
      county || 'Nairobi County',
      domain || 'NLP & Swahili QA',
      JSON.stringify(DEFAULT_WORKER_PERMISSIONS),
      INITIAL_BONUS_CREDITS,
      generatedRefCode,
      referralCodeUsed ? String(referralCodeUsed).trim().toUpperCase() : null
    );

    const createdUser = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    return res.status(201).json({
      ok: true,
      isNew: true,
      user: formatUserResponse(createdUser),
      unlockedTaskCodes: [],
      unreadAlerts: []
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/users/:email', (req, res) => {
  const normalizedEmail = String(req.params.email || '').trim().toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(normalizedEmail);
  const access = evaluateUserAccess(user, { allowSuspendedRead: true });
  if (!access.allowed) {
    return res.status(access.status).json({ ok: false, code: access.code, error: access.error, reason: access.reason });
  }

  const unlocks = db.prepare('SELECT task_code FROM task_unlocks WHERE user_id = ?').all(user.id).map((r) => r.task_code);
  const payouts = db.prepare('SELECT * FROM payout_requests WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(user.id);
  const alerts = db.prepare('SELECT * FROM user_alerts WHERE user_id = ? ORDER BY id DESC LIMIT 25').all(user.id);
  return res.json({
    ok: true,
    user: formatUserResponse(user),
    unlockedTaskCodes: unlocks,
    payoutRequests: payouts,
    alerts
  });
});

/**
 * Acknowledge a warning or suspension alert from the user's dashboard
 */
app.post('/api/users/:email/alerts/:alertId/acknowledge', (req, res) => {
  const normalizedEmail = String(req.params.email || '').trim().toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(normalizedEmail);
  if (!user) return res.status(404).json({ ok: false, error: 'User not found.' });

  const alertId = Number(req.params.alertId);
  const result = db.prepare(`
    UPDATE user_alerts
    SET acknowledged_at = datetime('now')
    WHERE id = ? AND user_id = ?
  `).run(alertId, user.id);

  if (result.changes === 0) {
    return res.status(404).json({ ok: false, error: 'Alert not found for this user.' });
  }
  return res.json({ ok: true, acknowledgedAlertId: alertId });
});

// ============================================================================
// 6. PAYSTACK INCOMING PAYMENT ROUTES (COLLECTIONS ONLY)
// ============================================================================

/**
 * Step A: Initialize a Paystack KES checkout session for purchasing Task Credits.
 * Frontend can either redirect to `authorization_url` OR pass `reference` & `amountSubunits`
 * into `PaystackPop.setup(...)`.
 */
app.post('/api/paystack/initialize', async (req, res) => {
  try {
    const { email, credits, callbackUrl } = req.body || {};
    if (!email) {
      return res.status(400).json({ ok: false, error: 'User email is required.' });
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email).trim().toLowerCase());
    const access = evaluateUserAccess(user, { requiredPermission: 'credits:buy' });
    if (!access.allowed) {
      return res.status(access.status).json({ ok: false, code: access.code, error: access.error, reason: access.reason });
    }

    const pricing = calculateCreditBundlePricing(credits);
    const reference = `KP-PS-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    db.prepare(`
      INSERT INTO paystack_transactions (reference, user_id, credits_purchased, discount_percent, amount_usd, amount_kes, amount_subunits, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
    `).run(
      reference,
      user.id,
      pricing.credits,
      pricing.discountPercent,
      pricing.amountUSD,
      pricing.amountKES,
      pricing.amountSubunits
    );

    // Call Paystack Initialize Transaction API
    const psResponse = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        email: user.email,
        amount: pricing.amountSubunits,
        currency: 'KES',
        reference,
        channels: ['card', 'mobile_money'],
        callback_url: callbackUrl || undefined,
        metadata: {
          user_id: user.id,
          credits_purchased: pricing.credits,
          discount_percent: pricing.discountPercent,
          mpesa_phone: user.mpesa_phone
        }
      })
    });

    const psData = await psResponse.json();
    if (!psResponse.ok || !psData.status) {
      return res.status(502).json({
        ok: false,
        error: psData.message || 'Paystack initialization failed.',
        reference,
        pricing
      });
    }

    return res.json({
      ok: true,
      publicKey: PAYSTACK_PUBLIC_KEY,
      reference,
      pricing,
      authorizationUrl: psData.data.authorization_url,
      accessCode: psData.data.access_code
    });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message });
  }
});

/**
 * Step B: Verify a Paystack transaction directly with Paystack's `/transaction/verify/:reference` API
 * immediately after the inline popup callback fires.
 */
app.get('/api/paystack/verify/:reference', async (req, res) => {
  try {
    const reference = String(req.params.reference || '').trim();
    const localTx = db.prepare('SELECT * FROM paystack_transactions WHERE reference = ?').get(reference);
    if (!localTx) {
      return res.status(404).json({ ok: false, error: 'Unknown transaction reference.' });
    }

    if (localTx.status === 'success') {
      const user = db.prepare('SELECT id, email, full_name, credit_balance, wallet_kes FROM users WHERE id = ?').get(localTx.user_id);
      return res.json({ ok: true, alreadyProcessed: true, transaction: localTx, user });
    }

    const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`
      }
    });
    const verifyData = await verifyRes.json();

    if (!verifyRes.ok || !verifyData.status || !verifyData.data) {
      return res.status(502).json({ ok: false, error: verifyData.message || 'Paystack verification call failed.' });
    }

    const data = verifyData.data;
    if (data.status !== 'success') {
      return res.status(400).json({ ok: false, error: `Transaction status is '${data.status}'.` });
    }

    // Strict currency & amount verification
    if (data.currency !== 'KES' || Number(data.amount) < localTx.amount_subunits) {
      return res.status(400).json({
        ok: false,
        error: 'Currency or paid amount mismatch against expected credit bundle price.'
      });
    }

    const result = fulfillPaystackDepositTx(reference, data.channel, data);
    return res.json({
      ok: true,
      alreadyProcessed: result.alreadyProcessed,
      creditsAdded: localTx.credits_purchased,
      user: result.user
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * Step C: Paystack Webhook Endpoint (HMAC-SHA512 Signature Verified)
 * Configure this URL in Paystack Dashboard -> Settings -> API Keys & Webhooks:
 *   https://your-domain.com/api/paystack/webhook
 */
app.post('/api/paystack/webhook', (req, res) => {
  try {
    const signature = req.headers['x-paystack-signature'];
    if (!signature || !req.rawBody) {
      return res.status(401).send('Missing Paystack signature');
    }

    const expectedHash = crypto
      .createHmac('sha512', PAYSTACK_SECRET_KEY)
      .update(req.rawBody)
      .digest('hex');

    if (expectedHash !== signature) {
      return res.status(401).send('Invalid Paystack signature');
    }

    const event = req.body;
    if (event && event.event === 'charge.success' && event.data) {
      const { reference, status, currency, amount, channel } = event.data;
      const localTx = db.prepare('SELECT * FROM paystack_transactions WHERE reference = ?').get(reference);

      if (
        localTx &&
        status === 'success' &&
        currency === 'KES' &&
        Number(amount) >= localTx.amount_subunits
      ) {
        fulfillPaystackDepositTx(reference, channel, event.data);
      }
    }

    return res.sendStatus(200);
  } catch (err) {
    console.error('[Paystack Webhook Error]', err);
    return res.sendStatus(500);
  }
});

// ============================================================================
// 7. TASK CREDIT UNLOCKS & QA SUBMISSION ROUTES
// ============================================================================

/**
 * Deduct 2 credits to unlock a task for a user (idempotent if already unlocked).
 */
const unlockTaskTx = db.transaction((email, taskCode) => {
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  const access = evaluateUserAccess(user, { requiredPermission: 'tasks:work' });
  if (!access.allowed) {
    const err = new Error(access.error);
    err.code = access.code;
    err.status = access.status;
    throw err;
  }

  const existingUnlock = db
    .prepare('SELECT * FROM task_unlocks WHERE user_id = ? AND task_code = ?')
    .get(user.id, taskCode);

  if (existingUnlock) {
    return { alreadyUnlocked: true, creditBalance: user.credit_balance };
  }

  if (user.credit_balance < CREDITS_PER_TASK_UNLOCK) {
    const err = new Error('INSUFFICIENT_CREDITS');
    err.code = 'INSUFFICIENT_CREDITS';
    err.creditBalance = user.credit_balance;
    throw err;
  }

  db.prepare('UPDATE users SET credit_balance = credit_balance - ? WHERE id = ?').run(
    CREDITS_PER_TASK_UNLOCK,
    user.id
  );
  db.prepare('INSERT INTO task_unlocks (user_id, task_code, credits_spent) VALUES (?, ?, ?)').run(
    user.id,
    taskCode,
    CREDITS_PER_TASK_UNLOCK
  );

  const updated = db.prepare('SELECT credit_balance FROM users WHERE id = ?').get(user.id);
  return { alreadyUnlocked: false, creditBalance: updated.credit_balance };
});

app.post('/api/tasks/unlock', (req, res) => {
  try {
    const { email, taskCode } = req.body || {};
    if (!email || !taskCode) {
      return res.status(400).json({ ok: false, error: 'email and taskCode are required.' });
    }
    const result = unlockTaskTx(String(email).trim().toLowerCase(), String(taskCode).trim());
    return res.json({
      ok: true,
      alreadyUnlocked: result.alreadyUnlocked,
      creditBalance: result.creditBalance,
      depleted: result.creditBalance < CREDITS_PER_TASK_UNLOCK
    });
  } catch (err) {
    if (err.code === 'INSUFFICIENT_CREDITS') {
      return res.status(402).json({
        ok: false,
        code: 'INSUFFICIENT_CREDITS',
        error: `You need ${CREDITS_PER_TASK_UNLOCK} credits to unlock this task. Minimum top-up is ${MIN_CREDIT_DEPOSIT} credits.`,
        creditBalance: err.creditBalance
      });
    }
    return res.status(err.status || 400).json({ ok: false, code: err.code || 'UNLOCK_ERROR', error: err.message });
  }
});

/**
 * Submit a completed QA task (enforces active account, task unlock + 70-word minimum + unpaid QA rules).
 * Credits ONLY the task's base KES payout to `wallet_kes`.
 */
const submitTaskTx = db.transaction((payload) => {
  const { email, taskCode, taskTitle, domain, selectedOption, writtenJustification, allRulesChecked, payoutKES } = payload;

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  const access = evaluateUserAccess(user, { requiredPermission: 'tasks:work' });
  if (!access.allowed) {
    const err = new Error(access.error);
    err.code = access.code;
    err.status = access.status;
    throw err;
  }

  const unlocked = db
    .prepare('SELECT id FROM task_unlocks WHERE user_id = ? AND task_code = ?')
    .get(user.id, taskCode);
  if (!unlocked) {
    throw new Error('Task must be unlocked with 2 credits before submission.');
  }

  const alreadySubmitted = db
    .prepare('SELECT id FROM task_submissions WHERE user_id = ? AND task_code = ?')
    .get(user.id, taskCode);
  if (alreadySubmitted) {
    throw new Error('This task has already been submitted.');
  }

  if (!allRulesChecked) {
    throw new Error('All Mandatory QA Rules must be verified before submission.');
  }

  const words = countWords(writtenJustification);
  if (words < MIN_QA_WORDS) {
    throw new Error(`Written justification must be at least ${MIN_QA_WORDS} words (received ${words}).`);
  }

  const cleanPayoutKES = Number(payoutKES);
  if (!Number.isFinite(cleanPayoutKES) || cleanPayoutKES <= 0 || cleanPayoutKES > 500) {
    throw new Error('Invalid task payout amount.');
  }

  db.prepare(`
    INSERT INTO task_submissions (user_id, task_code, task_title, domain, selected_option, written_justification, word_count, payout_kes, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Credited')
  `).run(
    user.id,
    taskCode,
    taskTitle || 'AI Training Microtask',
    domain || 'General',
    selectedOption,
    String(writtenJustification).trim(),
    words,
    cleanPayoutKES
  );

  db.prepare('UPDATE users SET wallet_kes = wallet_kes + ? WHERE id = ?').run(cleanPayoutKES, user.id);

  const updatedUser = db.prepare('SELECT id, email, credit_balance, wallet_kes FROM users WHERE id = ?').get(user.id);
  return { wordCount: words, creditedKES: cleanPayoutKES, user: updatedUser };
});

app.post('/api/tasks/submit', (req, res) => {
  try {
    const body = req.body || {};
    if (!body.email || !body.taskCode || !body.selectedOption || !body.writtenJustification) {
      return res.status(400).json({ ok: false, error: 'Missing required submission fields.' });
    }
    const result = submitTaskTx({
      ...body,
      email: String(body.email).trim().toLowerCase(),
      taskCode: String(body.taskCode).trim()
    });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return res.status(err.status || 400).json({ ok: false, code: err.code || 'SUBMISSION_ERROR', error: err.message });
  }
});

// ============================================================================
// 8. PAYOUT REQUESTS — STRICTLY "PROCESSING" FOR EXTERNAL SETTLEMENT
// ============================================================================

/**
 * Deducts requested KES from `wallet_kes` and creates a withdrawal record
 * locked in `Processing` status (to be settled externally on your separate payout platform).
 * Requires active account, `payouts:request` permission, and `authenticated` balance status.
 */
const requestPayoutTx = db.transaction((email, amountKES, overridePhone) => {
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  const access = evaluateUserAccess(user, {
    requiredPermission: 'payouts:request',
    requireAuthenticatedBalance: true
  });
  if (!access.allowed) {
    const err = new Error(access.error);
    err.code = access.code;
    err.status = access.status;
    throw err;
  }

  const amount = Number(amountKES);
  if (!Number.isFinite(amount) || amount < MIN_WITHDRAWAL_KES) {
    throw new Error(`Minimum withdrawal amount is KES ${MIN_WITHDRAWAL_KES}.`);
  }
  if (amount > user.wallet_kes) {
    throw new Error('Requested amount exceeds available KES wallet balance.');
  }

  const targetPhone = overridePhone ? normalizeKenyanPhone(overridePhone) : user.mpesa_phone;
  if (!targetPhone) {
    throw new Error('Valid +254 mobile number is required.');
  }

  db.prepare('UPDATE users SET wallet_kes = wallet_kes - ? WHERE id = ?').run(amount, user.id);

  const info = db.prepare(`
    INSERT INTO payout_requests (user_id, mpesa_phone, amount_kes, status)
    VALUES (?, ?, ?, 'Processing')
  `).run(user.id, targetPhone, amount);

  const payout = db.prepare('SELECT * FROM payout_requests WHERE id = ?').get(info.lastInsertRowid);
  const updatedUser = db.prepare('SELECT id, email, credit_balance, wallet_kes FROM users WHERE id = ?').get(user.id);
  return { payout, user: updatedUser };
});

app.post('/api/payouts/request', (req, res) => {
  try {
    const { email, amountKES, mpesaPhone } = req.body || {};
    if (!email || amountKES === undefined) {
      return res.status(400).json({ ok: false, error: 'email and amountKES are required.' });
    }
    const result = requestPayoutTx(String(email).trim().toLowerCase(), amountKES, mpesaPhone);
    return res.status(201).json({
      ok: true,
      message: 'Payout request queued in Processing status for external settlement.',
      payout: result.payout,
      user: result.user
    });
  } catch (err) {
    return res.status(err.status || 400).json({ ok: false, code: err.code || 'PAYOUT_ERROR', error: err.message });
  }
});

// ============================================================================
// 9. ADMIN GOVERNANCE: PERMISSIONS, SUSPENSIONS, BANS, BALANCES & ALERTS
// ============================================================================

/**
 * List/search users with status, balance hold state, permissions, and warning counts
 */
app.get('/api/admin/users', requireAdmin, (req, res) => {
  const statusFilter = req.query.status ? String(req.query.status).trim() : null;
  const search = req.query.q ? `%${String(req.query.q).trim().toLowerCase()}%` : null;

  let query = 'SELECT * FROM users WHERE 1=1';
  const params = [];

  if (statusFilter) {
    query += ' AND account_status = ?';
    params.push(statusFilter);
  }
  if (search) {
    query += ' AND (lower(email) LIKE ? OR lower(full_name) LIKE ? OR mpesa_phone LIKE ?)';
    params.push(search, search, search);
  }
  query += ' ORDER BY id DESC LIMIT 200';

  const users = db.prepare(query).all(...params).map(formatUserResponse);
  return res.json({ ok: true, count: users.length, availablePermissions: KNOWN_PERMISSIONS, users });
});

/**
 * Grant or revoke granular permissions and/or update user role (`worker` | `moderator` | `admin`)
 */
app.patch('/api/admin/users/:userId/permissions', requireAdmin, (req, res) => {
  try {
    const userId = Number(req.params.userId);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) return res.status(404).json({ ok: false, error: 'User not found.' });

    const { grant = [], revoke = [], role, notifyUser = false } = req.body || {};
    const currentPerms = new Set(parsePermissions(user.permissions_json));

    if (Array.isArray(grant)) {
      grant.forEach((p) => {
        const clean = String(p).trim();
        if (clean) currentPerms.add(clean);
      });
    }
    if (Array.isArray(revoke)) {
      revoke.forEach((p) => {
        const clean = String(p).trim();
        currentPerms.delete(clean);
      });
    }

    const validRoles = ['worker', 'moderator', 'admin'];
    const nextRole = role && validRoles.includes(role) ? role : user.role;
    const updatedPermList = Array.from(currentPerms);

    db.prepare(`
      UPDATE users
      SET permissions_json = ?, role = ?
      WHERE id = ?
    `).run(JSON.stringify(updatedPermList), nextRole, userId);

    if (notifyUser) {
      createUserAlert(userId, {
        alertType: 'info',
        severity: 'low',
        title: 'Account Permissions Updated',
        message: `An administrator updated your account role (${nextRole}) and active permissions.`,
        issuedBy: req.adminActor
      });
    }

    logAdminAction(req.adminActor, userId, 'UPDATE_PERMISSIONS', {
      role: nextRole,
      granted: grant,
      revoked: revoke,
      resultingPermissions: updatedPermList
    });

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    return res.json({ ok: true, user: formatUserResponse(updated) });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message });
  }
});

/**
 * Suspend, Ban, or Reactivate an account.
 * - `ban`: permanently blocks login and all API access; freezes balance if requested.
 * - `suspend`: blocks task work/payouts until `suspendedUntil` (or until lifted) and issues a suspension alert.
 * - `activate`: lifts suspension/ban and restores active access.
 */
app.post('/api/admin/users/:userId/account-status', requireAdmin, (req, res) => {
  try {
    const userId = Number(req.params.userId);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) return res.status(404).json({ ok: false, error: 'User not found.' });

    const { action, reason, durationHours, alsoSuspendBalance = false } = req.body || {};
    const validActions = ['suspend', 'ban', 'activate'];
    if (!validActions.includes(action)) {
      return res.status(400).json({ ok: false, error: "action must be 'suspend', 'ban', or 'activate'." });
    }

    const cleanReason = String(reason || '').trim() || `Administrative ${action} action.`;
    let nextStatus = 'active';
    let suspendedUntil = null;

    if (action === 'suspend') {
      nextStatus = 'suspended';
      if (durationHours && Number(durationHours) > 0) {
        suspendedUntil = new Date(Date.now() + Number(durationHours) * 3600 * 1000).toISOString();
      }
    } else if (action === 'ban') {
      nextStatus = 'banned';
    }

    db.prepare(`
      UPDATE users
      SET account_status = ?,
          status_reason = ?,
          suspended_until = ?,
          balance_status = CASE
            WHEN ? = 1 AND ? IN ('suspend', 'ban') THEN 'suspended'
            WHEN ? = 'activate' THEN 'authenticated'
            ELSE balance_status
          END,
          balance_hold_reason = CASE
            WHEN ? = 1 AND ? IN ('suspend', 'ban') THEN ?
            WHEN ? = 'activate' THEN NULL
            ELSE balance_hold_reason
          END
      WHERE id = ?
    `).run(
      nextStatus,
      action === 'activate' ? null : cleanReason,
      suspendedUntil,
      alsoSuspendBalance ? 1 : 0,
      action,
      action,
      alsoSuspendBalance ? 1 : 0,
      action,
      cleanReason,
      action,
      userId
    );

    const alertTitle =
      action === 'ban'
        ? 'Account Permanently Banned'
        : action === 'suspend'
        ? 'Account Suspension Notice'
        : 'Account Reactivated';

    const alertMessage =
      action === 'activate'
        ? 'Your KaziPulse account has been reviewed and restored to active standing.'
        : `${cleanReason}${suspendedUntil ? ` (Suspended until ${suspendedUntil})` : ''}`;

    const alert = createUserAlert(userId, {
      alertType: action === 'activate' ? 'info' : action === 'ban' ? 'ban' : 'suspension',
      severity: action === 'ban' ? 'critical' : action === 'suspend' ? 'high' : 'low',
      title: alertTitle,
      message: alertMessage,
      issuedBy: req.adminActor
    });

    logAdminAction(req.adminActor, userId, `ACCOUNT_${action.toUpperCase()}`, {
      reason: cleanReason,
      suspendedUntil,
      alsoSuspendBalance
    });

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    return res.json({ ok: true, user: formatUserResponse(updated), alert });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message });
  }
});

/**
 * Authenticate, Suspend (freeze), place Under Review, or Adjust user KES/Credit balances
 */
app.post('/api/admin/users/:userId/balance-control', requireAdmin, (req, res) => {
  try {
    const userId = Number(req.params.userId);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) return res.status(404).json({ ok: false, error: 'User not found.' });

    const { balanceStatus, reason, adjustKesDelta = 0, adjustCreditsDelta = 0, sendAlert = true } = req.body || {};
    const validBalanceStates = ['authenticated', 'suspended', 'under_review'];
    const nextBalanceStatus = balanceStatus || user.balance_status;

    if (!validBalanceStates.includes(nextBalanceStatus)) {
      return res.status(400).json({
        ok: false,
        error: "balanceStatus must be 'authenticated', 'suspended', or 'under_review'."
      });
    }

    const kesDelta = Number(adjustKesDelta) || 0;
    const creditsDelta = Math.trunc(Number(adjustCreditsDelta) || 0);

    if (user.wallet_kes + kesDelta < 0) {
      return res.status(400).json({ ok: false, error: 'KES balance adjustment cannot result in a negative wallet balance.' });
    }
    if (user.credit_balance + creditsDelta < 0) {
      return res.status(400).json({ ok: false, error: 'Credit adjustment cannot result in negative credits.' });
    }

    const cleanReason = String(reason || '').trim() || null;

    db.prepare(`
      UPDATE users
      SET balance_status = ?,
          balance_hold_reason = ?,
          wallet_kes = wallet_kes + ?,
          credit_balance = credit_balance + ?
      WHERE id = ?
    `).run(
      nextBalanceStatus,
      nextBalanceStatus === 'authenticated' ? null : cleanReason || 'Balance held pending QA verification.',
      kesDelta,
      creditsDelta,
      userId
    );

    let alert = null;
    if (sendAlert) {
      const isHold = nextBalanceStatus !== 'authenticated';
      alert = createUserAlert(userId, {
        alertType: isHold ? 'balance_hold' : 'info',
        severity: isHold ? 'high' : 'low',
        title: isHold ? `Wallet Balance ${nextBalanceStatus === 'suspended' ? 'Suspended' : 'Under Review'}` : 'Wallet Balance Authenticated',
        message:
          cleanReason ||
          (isHold
            ? 'Your withdrawable KES balance is temporarily on hold pending QA audit.'
            : 'Your KES wallet balance has been verified and authenticated for payout requests.'),
        issuedBy: req.adminActor
      });
    }

    logAdminAction(req.adminActor, userId, 'BALANCE_CONTROL', {
      balanceStatus: nextBalanceStatus,
      reason: cleanReason,
      adjustKesDelta: kesDelta,
      adjustCreditsDelta: creditsDelta
    });

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    return res.json({ ok: true, user: formatUserResponse(updated), alert });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message });
  }
});

/**
 * Send formal warnings, suspension alerts, or compliance notices directly to a user
 */
app.post('/api/admin/users/:userId/alerts', requireAdmin, (req, res) => {
  try {
    const userId = Number(req.params.userId);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) return res.status(404).json({ ok: false, error: 'User not found.' });

    const { alertType = 'warning', severity = 'medium', title, message, incrementWarning = true } = req.body || {};
    if (!title || !message) {
      return res.status(400).json({ ok: false, error: 'title and message are required.' });
    }

    if (alertType === 'warning' && incrementWarning) {
      db.prepare('UPDATE users SET warning_count = warning_count + 1 WHERE id = ?').run(userId);
    }

    const alert = createUserAlert(userId, {
      alertType: String(alertType),
      severity: String(severity),
      title: String(title).trim(),
      message: String(message).trim(),
      issuedBy: req.adminActor
    });

    logAdminAction(req.adminActor, userId, 'SEND_USER_ALERT', {
      alertId: alert.id,
      alertType,
      severity,
      title
    });

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    return res.status(201).json({ ok: true, alert, user: formatUserResponse(updated) });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message });
  }
});

/**
 * Admin Audit Trail (tracks all permission changes, bans, suspensions, balance holds & warnings)
 */
app.get('/api/admin/audit-logs', requireAdmin, (_req, res) => {
  const logs = db.prepare('SELECT * FROM admin_audit_logs ORDER BY id DESC LIMIT 100').all();
  return res.json({ ok: true, count: logs.length, logs });
});

/**
 * Admin Endpoint: View all `Processing` payout requests
 */
app.get('/api/admin/payouts/processing', requireAdmin, (_req, res) => {
  const rows = db.prepare(`
    SELECT
      p.id AS payout_id,
      u.full_name,
      u.email,
      p.mpesa_phone,
      p.amount_kes,
      p.status,
      p.requested_at
    FROM payout_requests p
    JOIN users u ON u.id = p.user_id
    WHERE p.status = 'Processing'
    ORDER BY p.requested_at ASC
  `).all();

  return res.json({ ok: true, count: rows.length, payouts: rows });
});

/**
 * Admin Endpoint: Export all `Processing` payout requests as CSV
 * so you can upload the batch into your external payout platform.
 */
app.get('/api/admin/payouts/processing.csv', requireAdmin, (_req, res) => {
  const rows = db.prepare(`
    SELECT
      p.id AS payout_id,
      u.full_name,
      u.email,
      p.mpesa_phone,
      p.amount_kes,
      p.status,
      p.requested_at
    FROM payout_requests p
    JOIN users u ON u.id = p.user_id
    WHERE p.status = 'Processing'
    ORDER BY p.requested_at ASC
  `).all();

  const header = 'payout_id,full_name,email,mpesa_phone,amount_kes,status,requested_at';
  const csvLines = rows.map((r) =>
    [
      r.payout_id,
      `"${String(r.full_name).replace(/"/g, '""')}"`,
      r.email,
      r.mpesa_phone,
      Number(r.amount_kes).toFixed(2),
      r.status,
      r.requested_at
    ].join(',')
  );

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="kazipulse-processing-payouts-${Date.now()}.csv"`);
  return res.send([header, ...csvLines].join('\n'));
});

app.get('/', (_req, res) => {
  res.sendFile('index.html', { root: __dirname });
});

app.get('/admin', (_req, res) => {
  res.sendFile('admin.html', { root: __dirname });
});

app.get('/admin.html', (_req, res) => {
  res.sendFile('admin.html', { root: __dirname });
});

// ============================================================================
// 9. START SERVER
// ============================================================================
// 10. START SERVER
// ============================================================================
app.listen(PORT, () => {
  console.log(`KaziPulse Paystack Backend running on http://localhost:${PORT}`);
});
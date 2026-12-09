const fs = require('fs');
const path = require('path');

if (typeof __dirname !== 'undefined') {
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    require('dotenv').config({ path: envPath, quiet: true });
  }
}

const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const { createClient } = require('@supabase/supabase-js');
const {
  AFRICAN_COUNTRIES,
  AFRICAN_PAYOUT_OPTIONS_BY_COUNTRY,
  calculateCreditBundlePricing,
  countWords,
  shuffleTaskQueueForUser
} = require('./lib/business-rules');
const {
  KNOWN_PERMISSIONS,
  KNOWN_ROLES,
  ROLE_PERMISSION_PRESETS,
  resolveRolePermissions
} = require('./lib/role-permissions');

const PORT = Number(process.env.PORT || 4000);
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PAYSTACK_PUBLIC_KEY = process.env.PAYSTACK_PUBLIC_KEY;
const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;

for (const [name, value] of Object.entries({
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY,
  PAYSTACK_PUBLIC_KEY
})) {
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
}

if (!PAYSTACK_SECRET_KEY) throw new Error('Missing required environment variable: PAYSTACK_SECRET_KEY');
if (!/^pk_(?:test|live)_/.test(PAYSTACK_PUBLIC_KEY)) {
  throw new Error('PAYSTACK_PUBLIC_KEY must be a Paystack test or live public key.');
}
if (!/^sk_(?:test|live)_/.test(PAYSTACK_SECRET_KEY)) {
  throw new Error('PAYSTACK_SECRET_KEY must be a Paystack test or live secret key.');
}
const PAYSTACK_MODE = PAYSTACK_SECRET_KEY.startsWith('sk_live_') ? 'live' : 'test';

function normalizeSupabaseUrl(rawUrl) {
  let normalized = String(rawUrl || '').trim();
  normalized = normalized.replace(/^https?:\/\/https?:\/\//i, 'https://');
  normalized = normalized.replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
  const parsed = new URL(normalized);
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('SUPABASE_URL must use http or https.');
  }
  return parsed.origin;
}

const normalizedSupabaseUrl = normalizeSupabaseUrl(SUPABASE_URL);
const supabaseOrigin = new URL(normalizedSupabaseUrl).origin;
const supabase = createClient(normalizedSupabaseUrl, SUPABASE_SERVICE_ROLE_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  }
});

const app = express();
app.set('trust proxy', 1);
const CREDITS_PER_TASK_UNLOCK = 2;
const MIN_QA_WORDS = 70;
const MIN_WITHDRAWAL_USD = 20;

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.tailwindcss.com', 'https://cdn.jsdelivr.net', 'https://js.paystack.co'],
        scriptSrcAttr: ["'unsafe-inline'"],
        frameSrc: ["'self'", 'https://checkout.paystack.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://paystack.com', 'https://cdn.jsdelivr.net'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        connectSrc: ["'self'", supabaseOrigin]
      }
    }
  })
);
app.use(
  express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    }
  })
);

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function throwIfError(error, operation) {
  if (!error) return;
  const err = new Error(error.message || `Supabase ${operation} failed.`);
  err.code = error.code;
  err.operation = operation;
  throw err;
}

function getPayoutDisplayFields(payout) {
  const destinationDetails = String(payout.destination_details || '');
  const providerMatch = /^Provider: ([^\r\n]+)\r?\n?/.exec(destinationDetails);
  return {
    payout_method: providerMatch ? providerMatch[1] : payout.payout_method,
    destination_details: providerMatch
      ? destinationDetails.slice(providerMatch[0].length)
      : destinationDetails
  };
}

async function getProfile(userId) {
  const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle();
  throwIfError(error, 'profile lookup');
  return data;
}

function checkProfileAccess(profile, { permission, requireAuthenticatedBalance = false } = {}) {
  if (!profile) return { status: 404, code: 'USER_NOT_FOUND', error: 'User profile not found.' };
  if (profile.account_status === 'banned') {
    return { status: 403, code: 'ACCOUNT_BANNED', error: 'This account has been banned.' };
  }
  if (
    profile.account_status === 'suspended' &&
    (!profile.suspended_until || new Date(profile.suspended_until).getTime() > Date.now())
  ) {
    return {
      status: 403,
      code: 'ACCOUNT_SUSPENDED',
      error: 'This account is currently suspended.',
      reason: profile.status_reason,
      suspendedUntil: profile.suspended_until
    };
  }
  if (requireAuthenticatedBalance && profile.balance_status !== 'authenticated') {
    return {
      status: 423,
      code: 'BALANCE_SUSPENDED',
      error: 'Your wallet balance cannot process payouts.',
      reason: profile.balance_hold_reason
    };
  }
  if (permission && !(profile.permissions || []).includes(permission)) {
    return {
      status: 403,
      code: 'PERMISSION_REVOKED',
      error: `Missing required permission: '${permission}'.`
    };
  }
  return null;
}

async function requireAuth(req, res, next) {
  const match = /^Bearer\s+(.+)$/i.exec(req.get('authorization') || '');
  if (!match) {
    return res.status(401).json({ ok: false, error: 'A valid bearer token is required.' });
  }
  const { data, error } = await supabase.auth.getUser(match[1]);
  if (error || !data.user) {
    return res.status(401).json({ ok: false, error: 'The Supabase session is invalid or expired.' });
  }
  req.authUser = data.user;
  next();
}

async function requireAdmin(req, res, next) {
  const profile = await getProfile(req.authUser.id);
  if (!profile || profile.role !== 'admin') {
    return res.status(403).json({ ok: false, error: 'Administrator access is required.' });
  }
  req.adminProfile = profile;
  next();
}

function apiFailure(res, error, defaultStatus = 400) {
  const knownErrors = {
    USER_NOT_FOUND: [404, 'User profile not found.'],
    INSUFFICIENT_CREDITS: [402, 'You need 2 credits to unlock this task.'],
    TASK_NOT_FOUND: [404, 'Task not found or no longer active.'],
    TASK_NOT_UNLOCKED: [409, 'Unlock this task before submitting it.'],
    TASK_ALREADY_SUBMITTED: [409, 'This task has already been submitted.'],
    MINIMUM_WORD_COUNT: [400, `Written justification must contain at least ${MIN_QA_WORDS} words.`],
    QA_RULES_INCOMPLETE: [400, 'Complete all mandatory QA rules before submitting.'],
    INVALID_TASK_OPTION: [400, 'Select one of the available task options.'],
    ACCOUNT_BANNED: [403, 'This account has been banned.'],
    ACCOUNT_SUSPENDED: [403, 'This account is currently suspended.'],
    ACCOUNT_INACTIVE: [403, 'This account is not active.'],
    PERMISSION_REVOKED: [403, 'This account is not allowed to perform this action.'],
    BALANCE_SUSPENDED: [423, 'Your wallet balance cannot process payouts.'],
    INVALID_COUNTRY: [400, 'Select a supported country in your profile before requesting a payout.'],
    MINIMUM_PAYOUT: [400, `Minimum payout request is $${MIN_WITHDRAWAL_USD.toFixed(2)}.`],
    INSUFFICIENT_BALANCE: [400, 'Requested amount exceeds the available wallet balance.'],
    INVALID_PAYOUT_DETAILS: [400, 'Enter valid payout destination details.'],
    UNKNOWN_TRANSACTION: [404, 'Unknown payment reference.'],
    TRANSACTION_NOT_PENDING: [409, 'This payment is no longer pending.'],
    PAYMENT_DETAILS_MISMATCH: [400, 'Payment details do not match the pending purchase.'],
    INVALID_PAYMENT_AMOUNT: [400, 'The payment amount is invalid.'],
    INVALID_BALANCE_ADJUSTMENT: [400, 'Balance adjustment is outside the supported balance range.']
  };
  const message = String(error && error.message || 'Request failed.');
  const known = knownErrors[message];
  return res.status(known ? known[0] : defaultStatus).json({
    ok: false,
    code: known ? message : error && error.code || 'REQUEST_FAILED',
    error: known ? known[1] : defaultStatus >= 500 ? 'Request could not be completed.' : message
  });
}

async function createAlert(userId, alert) {
  const { data, error } = await supabase
    .from('user_alerts')
    .insert({ user_id: userId, ...alert })
    .select('*')
    .single();
  throwIfError(error, 'alert creation');
  return data;
}

async function logAdminAction(actor, targetUserId, action, details = {}) {
  const { error } = await supabase.from('admin_audit_logs').insert({
    actor,
    target_user_id: targetUserId || null,
    action,
    details_json: details
  });
  throwIfError(error, 'audit log write');
}

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.get('/api/config', (_req, res) => {
  res.json({
    supabaseUrl: normalizedSupabaseUrl,
    supabaseAnonKey: SUPABASE_ANON_KEY,
    paystackPublicKey: PAYSTACK_PUBLIC_KEY,
    paystackMode: PAYSTACK_MODE,
    payoutOptionsByCountry: AFRICAN_PAYOUT_OPTIONS_BY_COUNTRY
  });
});

app.get(
  '/api/me',
  requireAuth,
  asyncRoute(async (req, res) => {
    const [profile, unlocks, submissions, payouts, alerts, payments, referrals] = await Promise.all([
      getProfile(req.authUser.id),
      supabase.from('task_unlocks').select('task_code').eq('user_id', req.authUser.id),
      supabase.from('task_submissions')
        .select('task_code,task_title,domain,payout_usd,status,submitted_at')
        .eq('user_id', req.authUser.id),
      supabase.from('payout_requests').select('*').eq('user_id', req.authUser.id).order('requested_at', { ascending: false }).limit(20),
      supabase.from('user_alerts').select('*').eq('user_id', req.authUser.id).order('created_at', { ascending: false }).limit(25),
      supabase.from('paystack_transactions')
        .select('reference,credits_purchased,amount_usd,status,created_at')
        .eq('user_id', req.authUser.id),
      supabase.from('referrals')
        .select('referred_id,status,bonus_usd,created_at,verified_at')
        .eq('referrer_id', req.authUser.id)
        .order('created_at', { ascending: false })
        .limit(20)
    ]);
    throwIfError(unlocks.error, 'task unlock lookup');
    throwIfError(submissions.error, 'task submission lookup');
    throwIfError(payouts.error, 'payout lookup');
    throwIfError(alerts.error, 'alert lookup');
    throwIfError(payments.error, 'payment lookup');
    throwIfError(referrals.error, 'referral lookup');
    if (!profile) return res.status(404).json({ ok: false, error: 'User profile not found.' });
    const access = checkProfileAccess(profile);
    if (access) {
      return res.status(access.status).json({ ok: false, ...access, alerts: alerts.data || [] });
    }
    const referralRows = referrals.data || [];
    const referredIds = referralRows.map((row) => row.referred_id);
    let referredProfiles = [];
    if (referredIds.length) {
      const referredLookup = await supabase
        .from('profiles')
        .select('id,full_name,country')
        .in('id', referredIds);
      throwIfError(referredLookup.error, 'referred profile lookup');
      referredProfiles = referredLookup.data || [];
    }
    const referredById = Object.fromEntries(referredProfiles.map((row) => [row.id, row]));
    const referralHistory = referralRows.map((row) => {
      const referred = referredById[row.referred_id];
      return {
        name: referred ? referred.full_name : 'Invited freelancer',
        country: referred ? referred.country : '',
        status: row.status === 'verified' ? 'Verified' : 'Signed up',
        bonusUSD: Number(row.status === 'verified' ? row.bonus_usd : 0),
        time: row.verified_at || row.created_at
      };
    });
    const payoutRequests = (payouts.data || []).map((row) => ({
      ...row,
      ...getPayoutDisplayFields(row)
    }));
    const ledger = [
      ...(submissions.data || []).map((row) => ({
        title: `${row.task_title} — Task payout`,
        amountUSD: Number(row.payout_usd),
        type: 'credit',
        status: row.status,
        time: row.submitted_at
      })),
      ...payoutRequests.map((row) => ({
        title: `Payout request (${row.payout_method} • ${row.payout_currency})`,
        amountUSD: Number(row.amount_usd),
        type: 'withdrawal',
        status: row.status,
        time: row.requested_at
      })),
      ...(payments.data || []).map((row) => ({
        title: `Paystack top-up (${row.credits_purchased} credits)`,
        amountUSD: Number(row.amount_usd),
        type: 'topup',
        status: row.status === 'success' ? 'Verified' : row.status,
        time: row.created_at
      }))
    ].sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime()).slice(0, 20);
    res.json({
      ok: true,
      user: { ...profile, email: req.authUser.email },
      unlockedTaskCodes: (unlocks.data || []).map((row) => row.task_code),
      completedTaskCodes: (submissions.data || []).map((row) => row.task_code),
      totalEarnedUSD: (submissions.data || []).reduce((total, row) => total + Number(row.payout_usd || 0), 0),
      payoutRequests,
      alerts: alerts.data || [],
      referralHistory,
      ledger
    });
  })
);

app.patch(
  '/api/profile',
  requireAuth,
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const { country, destinationFields } = body;
    const payoutOptionId = String(body.payoutOptionId || '').trim();
    if (!AFRICAN_COUNTRIES.includes(country)) {
      return res.status(400).json({ ok: false, error: 'Select a valid African country.' });
    }
    const countryOptions = AFRICAN_PAYOUT_OPTIONS_BY_COUNTRY[country];
    const payoutOption = countryOptions &&
      countryOptions.methods.find((method) => method.id === payoutOptionId);
    if (!payoutOption || !destinationFields || typeof destinationFields !== 'object' || Array.isArray(destinationFields)) {
      return res.status(400).json({ ok: false, error: 'Select a valid payout method and enter its destination details.' });
    }
    const normalizedFields = {};
    for (const field of payoutOption.fields) {
      const value = typeof destinationFields[field.key] === 'string'
        ? destinationFields[field.key].trim().replace(/\s+/g, ' ')
        : '';
      if (value.length < 2 || value.length > 120) {
        return res.status(400).json({ ok: false, error: 'Complete each payout destination field using 2 to 120 characters.' });
      }
      normalizedFields[field.key] = value;
    }
    const { data, error } = await supabase
      .from('profiles')
      .update({
        country,
        payout_option_id: payoutOptionId,
        payout_destination_fields: normalizedFields
      })
      .eq('id', req.authUser.id)
      .select('*')
      .single();
    throwIfError(error, 'profile update');
    res.json({ ok: true, user: { ...data, email: req.authUser.email } });
  })
);

app.get(
  '/api/tasks',
  requireAuth,
  asyncRoute(async (req, res) => {
    const { data, error } = await supabase
      .from('task_catalog')
      .select('code,title,domain,payout_usd,est_minutes,prompt,writing_guidance,options,rules')
      .eq('is_active', true)
      .order('created_at', { ascending: true })
      .order('code', { ascending: true });
    throwIfError(error, 'task catalog lookup');
    res.json({ ok: true, tasks: shuffleTaskQueueForUser(data || [], req.authUser.id) });
  })
);

app.post(
  '/api/users/alerts/:alertId/acknowledge',
  requireAuth,
  asyncRoute(async (req, res) => {
    const { data, error } = await supabase
      .from('user_alerts')
      .update({ acknowledged_at: new Date().toISOString() })
      .eq('id', req.params.alertId)
      .eq('user_id', req.authUser.id)
      .select('id')
      .maybeSingle();
    throwIfError(error, 'alert acknowledgement');
    if (!data) return res.status(404).json({ ok: false, error: 'Alert not found for this user.' });
    res.json({ ok: true, acknowledgedAlertId: data.id });
  })
);

app.post(
  '/api/tasks/unlock',
  requireAuth,
  asyncRoute(async (req, res) => {
    const taskCode = String(req.body && req.body.taskCode || '').trim();
    if (!taskCode) return res.status(400).json({ ok: false, error: 'taskCode is required.' });
    const profile = await getProfile(req.authUser.id);
    const access = checkProfileAccess(profile, { permission: 'tasks:work' });
    if (access) return res.status(access.status).json({ ok: false, ...access });
    const { data, error } = await supabase.rpc('unlock_task', {
      p_user_id: req.authUser.id,
      p_task_code: taskCode
    });
    throwIfError(error, 'task unlock');
    res.json({
      ok: true,
      ...data,
      depleted: Number(data.creditBalance) < CREDITS_PER_TASK_UNLOCK
    });
  })
);

app.post(
  '/api/tasks/submit',
  requireAuth,
  asyncRoute(async (req, res) => {
    const { taskCode, selectedOption, writtenJustification, checkedRuleCount } = req.body || {};
    if (!taskCode || !selectedOption || !writtenJustification) {
      return res.status(400).json({ ok: false, error: 'Missing required submission fields.' });
    }
    if (countWords(writtenJustification) < MIN_QA_WORDS) {
      return res.status(400).json({ ok: false, error: `Written justification must contain at least ${MIN_QA_WORDS} words.` });
    }
    const profile = await getProfile(req.authUser.id);
    const access = checkProfileAccess(profile, { permission: 'tasks:work' });
    if (access) return res.status(access.status).json({ ok: false, ...access });
    const { data, error } = await supabase.rpc('submit_task', {
      p_user_id: req.authUser.id,
      p_task_code: String(taskCode).trim(),
      p_selected_option: String(selectedOption).trim(),
      p_written_justification: String(writtenJustification).trim(),
      p_checked_rule_count: Number(checkedRuleCount)
    });
    throwIfError(error, 'task submission');
    res.json({ ok: true, ...data });
  })
);

app.post(
  '/api/paystack/initialize',
  requireAuth,
  asyncRoute(async (req, res) => {
    const profile = await getProfile(req.authUser.id);
    const access = checkProfileAccess(profile, { permission: 'credits:buy' });
    if (access) return res.status(access.status).json({ ok: false, ...access });
    let pricing;
    try {
      pricing = calculateCreditBundlePricing(req.body && req.body.credits);
    } catch (error) {
      return res.status(400).json({ ok: false, error: error.message });
    }
    const originHeader = req.get('origin');
    let callbackUrl;
    if (originHeader) {
      let origin;
      try {
        origin = new URL(originHeader);
      } catch {
        return res.status(400).json({ ok: false, error: 'Invalid checkout origin.' });
      }
      const requestHost = String(req.get('host') || '').toLowerCase();
      const isLocalHttp = origin.protocol === 'http:' &&
        ['localhost', '127.0.0.1'].includes(origin.hostname);
      if (
        origin.host.toLowerCase() !== requestHost ||
        (origin.protocol !== 'https:' && !isLocalHttp)
      ) {
        return res.status(400).json({ ok: false, error: 'Checkout origin must match this application.' });
      }
      callbackUrl = `${origin.origin}/`;
    }

    const reference = `KP-PS-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const { error: insertError } = await supabase.from('paystack_transactions').insert({
      reference,
      user_id: req.authUser.id,
      credits_purchased: pricing.credits,
      discount_percent: pricing.discountPercent,
      amount_usd: pricing.amountUSD,
      amount_kes: pricing.amountKES,
      amount_subunits: pricing.amountSubunits
    });
    throwIfError(insertError, 'payment record creation');

    const markInitializationFailed = async () => {
      const { error } = await supabase
        .from('paystack_transactions')
        .update({ status: 'failed' })
        .eq('reference', reference)
        .eq('status', 'pending');
      throwIfError(error, 'failed payment initialization update');
    };

    const paystackResponse = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        email: req.authUser.email,
        amount: pricing.amountSubunits,
        currency: 'KES',
        reference,
        channels: ['card', 'mobile_money'],
        ...(callbackUrl ? { callback_url: callbackUrl } : {}),
        metadata: {
          user_id: req.authUser.id,
          credits_purchased: pricing.credits,
          discount_percent: pricing.discountPercent
        }
      })
    });

    let paystackResult;
    try {
      paystackResult = await paystackResponse.json();
    } catch {
      await markInitializationFailed();
      return res.status(502).json({ ok: false, error: 'Paystack returned an invalid initialization response.' });
    }
    const checkout = paystackResult && paystackResult.data;
    let authorizationUrl;
    try {
      authorizationUrl = new URL(checkout && checkout.authorization_url);
    } catch {
      authorizationUrl = null;
    }
    if (
      !paystackResponse.ok ||
      !paystackResult ||
      !paystackResult.status ||
      !checkout ||
      checkout.reference !== reference ||
      !checkout.access_code ||
      !authorizationUrl ||
      authorizationUrl.protocol !== 'https:' ||
      authorizationUrl.hostname !== 'checkout.paystack.com'
    ) {
      await markInitializationFailed();
      return res.status(502).json({
        ok: false,
        error: paystackResult.message || 'Paystack could not initialize this payment.'
      });
    }

    res.json({
      ok: true,
      reference,
      pricing,
      accessCode: checkout.access_code,
      authorizationUrl: authorizationUrl.href
    });
  })
);

async function fulfillPaystackTransaction(reference, payload) {
  const { data, error } = await supabase.rpc('fulfill_paystack_deposit', {
    p_reference: reference,
    p_payload: payload
  });
  throwIfError(error, 'payment fulfillment');
  return data;
}

app.get(
  '/api/paystack/verify/:reference',
  requireAuth,
  asyncRoute(async (req, res) => {
    const reference = String(req.params.reference || '').trim();
    const { data: transaction, error: lookupError } = await supabase
      .from('paystack_transactions')
      .select('*')
      .eq('reference', reference)
      .eq('user_id', req.authUser.id)
      .maybeSingle();
    throwIfError(lookupError, 'payment lookup');
    if (!transaction) return res.status(404).json({ ok: false, error: 'Unknown payment reference.' });
    if (transaction.status === 'success') {
      return res.json({
        ok: true,
        alreadyProcessed: true,
        creditsAdded: Number(transaction.credits_purchased),
        transaction
      });
    }
    const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` }
    });
    let verification;
    try {
      verification = await response.json();
    } catch {
      return res.status(502).json({ ok: false, error: 'Paystack returned an invalid verification response.' });
    }
    if (!response.ok || !verification || !verification.status || !verification.data) {
      return res.status(502).json({
        ok: false,
        error: (verification && verification.message) || 'Paystack verification failed.'
      });
    }
    if (verification.data.reference !== reference) {
      return res.status(400).json({ ok: false, error: 'Paystack verification returned a different payment reference.' });
    }
    if (verification.data.status !== 'success') {
      return res.status(409).json({
        ok: false,
        error: `Payment is not complete (status: ${verification.data.status || 'unknown'}).`
      });
    }
    const result = await fulfillPaystackTransaction(reference, verification.data);
    res.json({ ok: true, ...result });
  })
);

app.post(
  '/api/paystack/webhook',
  asyncRoute(async (req, res) => {
    const signature = String(req.get('x-paystack-signature') || '');
    if (!signature || !req.rawBody) return res.status(401).send('Missing Paystack signature.');
    const expected = crypto.createHmac('sha512', PAYSTACK_SECRET_KEY).update(req.rawBody).digest('hex');
    const receivedBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    if (receivedBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(receivedBuffer, expectedBuffer)) {
      return res.status(401).send('Invalid Paystack signature.');
    }
    const event = req.body;
    if (event && event.event === 'charge.success' && event.data && event.data.reference) {
      const { data: transaction, error } = await supabase
        .from('paystack_transactions')
        .select('reference,status')
        .eq('reference', String(event.data.reference))
        .maybeSingle();
      throwIfError(error, 'webhook payment lookup');
      if (transaction && transaction.status === 'pending') {
        await fulfillPaystackTransaction(transaction.reference, event.data);
      }
    }
    res.sendStatus(200);
  })
);

app.post(
  '/api/payouts/request',
  requireAuth,
  asyncRoute(async (req, res) => {
    const amountUSD = Number(req.body && req.body.amountUSD);
    const payoutOptionId = String(req.body && req.body.payoutOptionId || '').trim();
    const submittedFields = req.body && req.body.destinationFields;
    const profile = await getProfile(req.authUser.id);
    const access = checkProfileAccess(profile, {
      permission: 'payouts:request',
      requireAuthenticatedBalance: true
    });
    if (access) return res.status(access.status).json({ ok: false, ...access });
    if (!AFRICAN_COUNTRIES.includes(profile.country)) {
      return res.status(400).json({ ok: false, error: 'Select a country in your profile before requesting a payout.' });
    }
    if (!Number.isFinite(amountUSD) || amountUSD <= 0 || amountUSD > 769230.76) {
      return res.status(400).json({ ok: false, error: 'Enter a valid payout amount.' });
    }
    if (amountUSD < MIN_WITHDRAWAL_USD) {
      return res.status(400).json({ ok: false, error: `Minimum payout request is $${MIN_WITHDRAWAL_USD.toFixed(2)}.` });
    }
    if (amountUSD > profile.wallet_usd) {
      return res.status(400).json({ ok: false, error: 'Requested amount exceeds the available wallet balance.' });
    }
    const countryOptions = AFRICAN_PAYOUT_OPTIONS_BY_COUNTRY[profile.country];
    const payoutOption = countryOptions &&
      countryOptions.methods.find((method) => method.id === payoutOptionId);
    if (!payoutOption || !submittedFields || typeof submittedFields !== 'object' || Array.isArray(submittedFields)) {
      return res.status(400).json({ ok: false, error: 'Enter valid payout destination details.' });
    }
    const formattedFields = payoutOption.fields.map((field) => {
      const value = typeof submittedFields[field.key] === 'string'
        ? submittedFields[field.key].trim().replace(/\s+/g, ' ')
        : '';
      return {
        value,
        line: value.length >= 2 && value.length <= 120 ? `${field.label}: ${value}` : ''
      };
    });
    if (formattedFields.some((field) => !field.line)) {
      return res.status(400).json({ ok: false, error: 'Enter all required payout destination details.' });
    }
    const destinationDetails = [
      `Provider: ${payoutOption.label}`,
      ...formattedFields.map((field) => field.line)
    ].join('\n');
    if (destinationDetails.length > 500) {
      return res.status(400).json({ ok: false, error: 'Enter shorter payout destination details.' });
    }
    const { data, error } = await supabase.rpc('request_payout', {
      p_user_id: req.authUser.id,
      p_amount_usd: Number(amountUSD.toFixed(2)),
      p_payout_currency: countryOptions.currency,
      p_payout_method: payoutOption.category,
      p_destination_details: destinationDetails
    });
    throwIfError(error, 'payout request');
    res.status(201).json({
      ok: true,
      message: 'Payout request queued in Processing status for external settlement.',
      ...data
    });
  })
);

app.get(
  '/api/admin/users',
  requireAuth,
  requireAdmin,
  asyncRoute(async (req, res) => {
    let query = supabase.from('profiles').select('*').order('created_at', { ascending: false }).limit(200);
    if (req.query.status) query = query.eq('account_status', String(req.query.status));
    if (req.query.q) {
      const term = String(req.query.q).replace(/[^a-z0-9@._+ -]/gi, '').trim();
      if (term) query = query.or(`email.ilike.%${term}%,full_name.ilike.%${term}%,country.ilike.%${term}%`);
    }
    const { data, error } = await query;
    throwIfError(error, 'admin user list');
    res.json({
      ok: true,
      count: data.length,
      availablePermissions: KNOWN_PERMISSIONS,
      availableRoles: KNOWN_ROLES,
      rolePermissionPresets: ROLE_PERMISSION_PRESETS,
      users: data
    });
  })
);

app.delete(
  '/api/admin/users/:userId',
  requireAuth,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const userId = req.params.userId;
    if (userId === req.authUser.id) {
      return res.status(400).json({ ok: false, error: 'You cannot delete your own administrator account.' });
    }
    const { data: user, error: lookupError } = await supabase
      .from('profiles').select('id, email, role').eq('id', userId).maybeSingle();
    throwIfError(lookupError, 'admin user lookup');
    if (!user) return res.status(404).json({ ok: false, error: 'User not found.' });
    if (user.role === 'admin') {
      return res.status(409).json({ ok: false, error: 'Administrator accounts cannot be deleted from this console.' });
    }
    const { error: deleteError } = await supabase.auth.admin.deleteUser(user.id);
    throwIfError(deleteError, 'admin account deletion');
    await logAdminAction(req.authUser.email, null, 'DELETE_USER_ACCOUNT', {
      userId: user.id,
      email: user.email
    });
    res.json({ ok: true, deletedUserId: user.id });
  })
);

app.patch(
  '/api/admin/users/:userId/permissions',
  requireAuth,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const { data: user, error: lookupError } = await supabase
      .from('profiles').select('*').eq('id', req.params.userId).maybeSingle();
    throwIfError(lookupError, 'admin user lookup');
    if (!user) return res.status(404).json({ ok: false, error: 'User not found.' });

    const { grant = [], revoke = [], role, notifyUser = false } = req.body || {};
    if (!Array.isArray(grant) || !Array.isArray(revoke) ||
        [...grant, ...revoke].some((item) => !KNOWN_PERMISSIONS.includes(item))) {
      return res.status(400).json({ ok: false, error: 'One or more permissions are invalid.' });
    }
    if (role && !KNOWN_ROLES.includes(role)) {
      return res.status(400).json({ ok: false, error: 'Invalid account role.' });
    }
    const nextRole = role || user.role;
    const permissions = resolveRolePermissions(
      user.permissions,
      user.role,
      nextRole,
      grant,
      revoke
    );
    const { data: updated, error } = await supabase.from('profiles').update({
      permissions,
      role: nextRole
    }).eq('id', user.id).select('*').single();
    throwIfError(error, 'permission update');
    if (notifyUser) {
      await createAlert(user.id, {
        alert_type: 'info',
        severity: 'low',
        title: 'Account Permissions Updated',
        message: `An administrator updated your account role (${updated.role}) and active permissions.`,
        issued_by: req.authUser.email
      });
    }
    await logAdminAction(req.authUser.email, user.id, 'UPDATE_PERMISSIONS', {
      role: updated.role, granted: grant, revoked: revoke, resultingPermissions: updated.permissions
    });
    res.json({ ok: true, user: updated });
  })
);

app.post(
  '/api/admin/users/:userId/account-status',
  requireAuth,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const { data: user, error: lookupError } = await supabase
      .from('profiles').select('*').eq('id', req.params.userId).maybeSingle();
    throwIfError(lookupError, 'admin user lookup');
    if (!user) return res.status(404).json({ ok: false, error: 'User not found.' });
    const { action, reason, durationHours, alsoSuspendBalance = false } = req.body || {};
    if (!['suspend', 'ban', 'activate'].includes(action)) {
      return res.status(400).json({ ok: false, error: "action must be 'suspend', 'ban', or 'activate'." });
    }
    const cleanReason = String(reason || '').trim() || `Administrative ${action} action.`;
    const suspendedUntil = action === 'suspend' && Number(durationHours) > 0
      ? new Date(Date.now() + Number(durationHours) * 3600000).toISOString()
      : null;
    const update = {
      account_status: action === 'activate' ? 'active' : action === 'ban' ? 'banned' : 'suspended',
      status_reason: action === 'activate' ? null : cleanReason,
      suspended_until: suspendedUntil
    };
    if (alsoSuspendBalance && action !== 'activate') {
      update.balance_status = 'suspended';
      update.balance_hold_reason = cleanReason;
    } else if (action === 'activate') {
      update.balance_status = 'authenticated';
      update.balance_hold_reason = null;
    }
    const { data: updated, error } = await supabase.from('profiles').update(update).eq('id', user.id).select('*').single();
    throwIfError(error, 'account status update');
    const alert = await createAlert(user.id, {
      alert_type: action === 'activate' ? 'info' : action === 'ban' ? 'ban' : 'suspension',
      severity: action === 'ban' ? 'critical' : action === 'suspend' ? 'high' : 'low',
      title: action === 'activate' ? 'Account Reactivated' : action === 'ban' ? 'Account Permanently Banned' : 'Account Suspension Notice',
      message: action === 'activate'
        ? 'Your account has been restored to active standing.'
        : `${cleanReason}${suspendedUntil ? ` (Suspended until ${suspendedUntil})` : ''}`,
      issued_by: req.authUser.email
    });
    await logAdminAction(req.authUser.email, user.id, `ACCOUNT_${action.toUpperCase()}`, {
      reason: cleanReason, suspendedUntil, alsoSuspendBalance
    });
    res.json({ ok: true, user: updated, alert });
  })
);

app.post(
  '/api/admin/users/:userId/balance-control',
  requireAuth,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const { balanceStatus, reason, adjustUsdDelta = 0, adjustCreditsDelta = 0, sendAlert = true } = req.body || {};
    const validStates = ['authenticated', 'suspended', 'under_review'];
    const rawUsdDelta = Number(adjustUsdDelta);
    const usdDelta = Math.round(rawUsdDelta * 100) / 100;
    const creditsDelta = Math.trunc(Number(adjustCreditsDelta));
    if (
      (balanceStatus && !validStates.includes(balanceStatus)) ||
      !Number.isFinite(rawUsdDelta) ||
      Math.abs(usdDelta) > 9999999999.99 ||
      !Number.isSafeInteger(creditsDelta) ||
      creditsDelta < -2147483648 ||
      creditsDelta > 2147483647
    ) {
      return res.status(400).json({ ok: false, error: 'Invalid balance status or adjustment.' });
    }
    const cleanReason = String(reason || '').trim() || null;
    const { data: updated, error } = await supabase.rpc('admin_update_balance', {
      p_user_id: req.params.userId,
      p_balance_status: balanceStatus || null,
      p_reason: cleanReason,
      p_adjust_usd_delta: usdDelta,
      p_adjust_credits_delta: creditsDelta
    });
    if (error && error.message === 'USER_NOT_FOUND') {
      return res.status(404).json({ ok: false, error: 'User not found.' });
    }
    throwIfError(error, 'balance control update');
    const nextStatus = updated.balance_status;
    let alert = null;
    if (sendAlert) {
      const isHold = nextStatus !== 'authenticated';
      alert = await createAlert(updated.id, {
        alert_type: isHold ? 'balance_hold' : 'info',
        severity: isHold ? 'high' : 'low',
        title: isHold ? `Wallet Balance ${nextStatus === 'suspended' ? 'Suspended' : 'Under Review'}` : 'Wallet Balance Authenticated',
        message: cleanReason || (isHold
          ? 'Your earnings balance is temporarily on hold pending review.'
          : 'Your earnings balance is available for payout requests.'),
        issued_by: req.authUser.email
      });
    }
    await logAdminAction(req.authUser.email, updated.id, 'BALANCE_CONTROL', {
      balanceStatus: nextStatus, reason: cleanReason, adjustUsdDelta: usdDelta, adjustCreditsDelta: creditsDelta
    });
    res.json({ ok: true, user: updated, alert });
  })
);

app.post(
  '/api/admin/users/:userId/alerts',
  requireAuth,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const userId = req.params.userId;
    const { data: user, error: lookupError } = await supabase
      .from('profiles').select('*').eq('id', userId).maybeSingle();
    throwIfError(lookupError, 'admin user lookup');
    if (!user) return res.status(404).json({ ok: false, error: 'User not found.' });
    const { alertType = 'warning', severity = 'medium', title, message, incrementWarning = true } = req.body || {};
    const allowedTypes = ['warning', 'suspension', 'ban', 'balance_hold', 'info'];
    const allowedSeverities = ['low', 'medium', 'high', 'critical'];
    if (!title || !message || !allowedTypes.includes(alertType) || !allowedSeverities.includes(severity)) {
      return res.status(400).json({ ok: false, error: 'Valid alert type, severity, title, and message are required.' });
    }
    let updated = user;
    if (alertType === 'warning' && incrementWarning) {
      const { data, error } = await supabase.from('profiles')
        .update({ warning_count: user.warning_count + 1 }).eq('id', user.id).select('*').single();
      throwIfError(error, 'warning count update');
      updated = data;
    }
    const alert = await createAlert(user.id, {
      alert_type: alertType,
      severity,
      title: String(title).trim(),
      message: String(message).trim(),
      issued_by: req.authUser.email
    });
    await logAdminAction(req.authUser.email, user.id, 'SEND_USER_ALERT', {
      alertId: alert.id, alertType, severity, title
    });
    res.status(201).json({ ok: true, alert, user: updated });
  })
);

app.get(
  '/api/admin/audit-logs',
  requireAuth,
  requireAdmin,
  asyncRoute(async (_req, res) => {
    const { data, error } = await supabase
      .from('admin_audit_logs').select('*').order('created_at', { ascending: false }).limit(100);
    throwIfError(error, 'audit log lookup');
    res.json({ ok: true, count: data.length, logs: data });
  })
);

async function getProcessingPayouts() {
  const { data, error } = await supabase
    .from('payout_requests')
    .select('id,user_id,amount_usd,payout_currency,payout_method,destination_details,status,requested_at,profiles!payout_requests_user_id_fkey(full_name,email,country)')
    .eq('status', 'Processing')
    .order('requested_at', { ascending: true });
  throwIfError(error, 'processing payout lookup');
  return (data || []).map((row) => {
    const displayFields = getPayoutDisplayFields(row);
    return {
      payout_id: row.id,
      full_name: row.profiles ? row.profiles.full_name : '',
      email: row.profiles ? row.profiles.email : '',
      country: row.profiles ? row.profiles.country : '',
      amount_usd: Number(row.amount_usd),
      payout_currency: row.payout_currency,
      payout_method: displayFields.payout_method,
      destination_details: displayFields.destination_details,
      status: row.status,
      requested_at: row.requested_at
    };
  });
}

app.get(
  '/api/admin/payouts/processing',
  requireAuth,
  requireAdmin,
  asyncRoute(async (_req, res) => {
    const payouts = await getProcessingPayouts();
    res.json({ ok: true, count: payouts.length, payouts });
  })
);

app.get(
  '/api/admin/payouts/processing.csv',
  requireAuth,
  requireAdmin,
  asyncRoute(async (_req, res) => {
    const payouts = await getProcessingPayouts();
    const escapeCsv = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const header = 'payout_id,full_name,email,country,amount_usd,payout_currency,payout_method,destination_details,status,requested_at';
    const rows = payouts.map((row) => [
      escapeCsv(row.payout_id),
      escapeCsv(row.full_name),
      escapeCsv(row.email),
      escapeCsv(row.country),
      Number(row.amount_usd).toFixed(2),
      escapeCsv(row.payout_currency),
      escapeCsv(row.payout_method),
      escapeCsv(row.destination_details),
      escapeCsv(row.status),
      escapeCsv(row.requested_at)
    ].join(','));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="kazipulse-processing-payouts-${Date.now()}.csv"`);
    res.send([header, ...rows].join('\r\n'));
  })
);

app.get('/vendor/supabase.js', (_req, res) => {
  res.sendFile(path.join(__dirname, 'node_modules', '@supabase', 'supabase-js', 'dist', 'umd', 'supabase.js'));
});
app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/invite', (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/invite/:referralCode', (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/admin', (_req, res) => res.sendFile(path.join(__dirname, 'admin.html')));
app.get('/admin.html', (_req, res) => res.sendFile(path.join(__dirname, 'admin.html')));
app.get('/withdrawal-history', (_req, res) => res.sendFile(path.join(__dirname, 'withdrawal-history.html')));
app.get('/withdrawal-history.html', (_req, res) => res.sendFile(path.join(__dirname, 'withdrawal-history.html')));

app.use('/api', (_req, res) => {
  res.status(404).json({ ok: false, error: 'API endpoint not found.' });
});

app.use((error, req, res, _next) => {
  const status = Number(error.statusCode) || 500;
  console.error(`[${req.method} ${req.path}] ${error.operation || 'request'}: ${error.code || error.message}`);
  if (status === 500) return apiFailure(res, error, 500);
  res.status(status).json({ ok: false, error: error.message });
});

const isCloudflareWorker =
  typeof globalThis.navigator !== 'undefined' &&
  globalThis.navigator.userAgent === 'Cloudflare-Workers';

const server = app.listen(PORT, () => {
  if (isCloudflareWorker) return;
  const address = server.address();
  const activePort = address && typeof address === 'object' ? address.port : PORT;
  console.log(`KaziPulse Supabase API running on http://localhost:${activePort}`);
});

module.exports = { app, server };

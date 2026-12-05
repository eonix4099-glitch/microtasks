const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const rootDir = path.resolve(__dirname, '..');

test('worker public assets stay synchronized with root HTML and vendor bundle', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const indexPublic = fs.readFileSync(path.join(rootDir, 'public', 'index.html'), 'utf8');
  const adminRoot = fs.readFileSync(path.join(rootDir, 'admin.html'), 'utf8');
  const adminPublic = fs.readFileSync(path.join(rootDir, 'public', 'admin.html'), 'utf8');
  const vendorPublic = path.join(rootDir, 'public', 'vendor', 'supabase.js');

  assert.equal(indexPublic, indexRoot);
  assert.equal(adminPublic, adminRoot);
  assert.ok(fs.existsSync(vendorPublic), 'public/vendor/supabase.js must exist');
  assert.ok(!indexRoot.includes('microtasks.kazipulse.workers.dev'), 'index.html must not hardcode workers.dev host');
});

test('task board offers 10, 20, and 30 tasks per page with next navigation', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

  for (const pageSize of [10, 20, 30]) {
    assert.match(indexRoot, new RegExp(`<option value="${pageSize}"`));
  }
  assert.match(indexRoot, /id="page-next-btn" onclick="changeTaskPage\(1\)"/);
  assert.doesNotMatch(indexRoot, /featured-all-count|View All <span/);
  assert.match(indexRoot, /function handleTaskPageSize\(val\)[\s\S]*?state\.currentPage = 1;[\s\S]*?renderTasksBoard\(\);/);
});

test('login forms report unavailable authentication clients instead of throwing', async () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const adminRoot = fs.readFileSync(path.join(rootDir, 'admin.html'), 'utf8');
  const cases = [
    {
      source: indexRoot,
      functionName: 'submitAuth',
      endMarker: '\n    async function signOut()',
      clientName: 'supabaseClient',
      initializationErrorName: 'supabaseInitializationError',
      client: null,
      message: 'Supabase configuration is unavailable.'
    },
    {
      source: adminRoot,
      functionName: 'signInAdmin',
      endMarker: '\n    async function signOutAdmin()',
      clientName: 'adminSupabase',
      initializationErrorName: 'adminSupabaseInitializationError',
      client: null,
      message: 'Supabase configuration is unavailable.'
    }
  ];

  for (const testCase of cases) {
    const start = testCase.source.indexOf(`    async function ${testCase.functionName}(`);
    const end = testCase.source.indexOf(testCase.endMarker, start);
    assert.ok(start >= 0 && end > start, `${testCase.functionName} function must exist`);
    const messages = [];
    const context = {
      [testCase.clientName]: testCase.client,
      [testCase.initializationErrorName]: testCase.message,
      setAuthMessage: (message) => messages.push(message),
      document: {
        getElementById: (id) => ({
          value: id.endsWith('email') ? ' user@example.com ' : 'password',
          set textContent(message) {
            messages.push(message);
          }
        })
      }
    };
    vm.runInNewContext(
      `${testCase.source.slice(start, end)}\nthis.login = ${testCase.functionName};`,
      context
    );

    await assert.doesNotReject(context.login({ preventDefault() {} }));
    assert.equal(messages[messages.length - 1], testCase.message);
  }
});

test('unlocked Work tasks lead the queue with the active task first', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    function getFilteredTasks() {');
  const end = indexRoot.indexOf('\n    function renderTasksBoard()', start);
  assert.ok(start >= 0 && end > start, 'getFilteredTasks function must exist');

  const context = {
    state: {
      tasks: [
        { code: 'locked', title: 'Locked', domain: 'General', estMinutes: 3, payoutKES: 20, status: 'Open' },
        { code: 'other-work', title: 'Other work', domain: 'General', estMinutes: 3, payoutKES: 20, status: 'Open' },
        { code: 'active-work', title: 'Active work', domain: 'General', estMinutes: 3, payoutKES: 20, status: 'Open' },
        { code: 'completed', title: 'Completed', domain: 'General', estMinutes: 3, payoutKES: 20, status: 'Completed' }
      ],
      selectedDomain: 'All',
      searchQuery: '',
      sortBy: 'default',
      activeTaskCode: 'active-work',
      unlockedTaskCodes: { 'other-work': true, 'active-work': true, completed: true }
    }
  };
  context.isTaskUnlocked = (task) => context.state.unlockedTaskCodes[task.code] === true;
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.getFilteredTasks = getFilteredTasks;`,
    context
  );

  const codes = Array.from(context.getFilteredTasks(), ({ task }) => task.code);
  assert.deepEqual(codes, ['active-work', 'other-work', 'locked', 'completed']);
});

test('only the next three affordable tasks receive bonus-unlock highlighting', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    function getBonusUnlockCodes(');
  const end = indexRoot.indexOf('\n    function renderTasksBoard()', start);
  assert.ok(start >= 0 && end > start, 'bonus unlock selection functions must exist');

  const context = {
    CREDITS_PER_TASK_UNLOCK: 2,
    state: {
      tasks: [
        { code: 'starter', title: 'Starter', domain: 'General', estMinutes: 3, payoutKES: 20, status: 'Open' },
        { code: 'bonus-1', title: 'Bonus 1', domain: 'General', estMinutes: 3, payoutKES: 20, status: 'Open' },
        { code: 'bonus-2', title: 'Bonus 2', domain: 'General', estMinutes: 3, payoutKES: 20, status: 'Open' },
        { code: 'bonus-3', title: 'Bonus 3', domain: 'General', estMinutes: 3, payoutKES: 20, status: 'Open' },
        { code: 'later', title: 'Later', domain: 'General', estMinutes: 3, payoutKES: 20, status: 'Open' }
      ],
      selectedDomain: 'All',
      searchQuery: '',
      sortBy: 'default',
      activeTaskCode: 'starter',
      creditBalance: 6,
      unlockedTaskCodes: { starter: true }
    }
  };
  context.isTaskUnlocked = (task) => context.state.unlockedTaskCodes[task.code] === true;
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.getBonusUnlockCodes = getBonusUnlockCodes;`,
    context
  );

  assert.deepEqual(Array.from(context.getBonusUnlockCodes()), ['bonus-1', 'bonus-2', 'bonus-3']);
  context.state.creditBalance = 4;
  assert.deepEqual(Array.from(context.getBonusUnlockCodes()), ['bonus-1', 'bonus-2']);
});

test('Kenyan towns ticker lists at least 20 towns and supports reduced motion', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const towns = Array.from(indexRoot.matchAll(/data-town="([^"]+)"/g), (match) => match[1]);

  assert.ok(new Set(towns).size >= 20);
  assert.match(indexRoot, /@keyframes townTickerScroll/);
  assert.match(indexRoot, /@media \(prefers-reduced-motion: reduce\)/);
});

test('Paystack appears only on the payment execution button', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const buttons = Array.from(indexRoot.matchAll(/<button\b[\s\S]*?<\/button>/gi), (match) => match[0]);
  const brandedButtons = buttons.filter((button) => /paystack/i.test(button));

  assert.equal(brandedButtons.length, 1);
  assert.match(brandedButtons[0], /id="confirm-credit-deposit-btn"/);
});

test('Express server serves /, /admin, /admin.html, /invite/:code, /vendor/supabase.js, and health/config APIs', async () => {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: rootDir,
    env: {
      ...process.env,
      PORT: '0',
      SUPABASE_URL: process.env.SUPABASE_URL || 'https://example.supabase.co',
      SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY || 'anon-test-key',
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || 'service-role-test-key',
      PAYSTACK_SECRET_KEY: process.env.PAYSTACK_SECRET_KEY || 'sk_test_00000000000000000000000000000000'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    const serverModulePort = await new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => reject(new Error(`Server startup timed out.\nstdout: ${stdout}\nstderr: ${stderr}`)), 8000);
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
        const match = /http:\/\/localhost:(\d+)/.exec(stdout);
        if (match) {
          clearTimeout(timer);
          resolve(Number(match[1]));
        }
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Server exited early with code ${code}.\nstdout: ${stdout}\nstderr: ${stderr}`));
      });
    });

    // When PORT=0 is passed, server.js logs localhost:0 before listen or actual port; check if 0 -> fail cleanly if needed
    assert.ok(serverModulePort > 0, `Expected positive listening port, got ${serverModulePort}`);
    const baseUrl = `http://127.0.0.1:${serverModulePort}`;

    for (const route of ['/', '/admin', '/admin.html', '/invite', '/invite/KP-TEST123']) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200, `Expected 200 for ${route}`);
      assert.match(res.headers.get('content-type') || '', /text\/html/);
    }

    const vendorRes = await fetch(`${baseUrl}/vendor/supabase.js`);
    assert.equal(vendorRes.status, 200);
    assert.match(vendorRes.headers.get('content-type') || '', /javascript/);

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { ok: true });

    const configRes = await fetch(`${baseUrl}/api/config`);
    assert.equal(configRes.status, 200);
    const config = await configRes.json();
    assert.ok(config.supabaseUrl);
    assert.ok(config.supabaseAnonKey);

    const notFoundRes = await fetch(`${baseUrl}/api/unknown`);
    assert.equal(notFoundRes.status, 404);
    assert.match(notFoundRes.headers.get('content-type') || '', /application\/json/);
    assert.deepEqual(await notFoundRes.json(), { ok: false, error: 'API endpoint not found.' });
  } finally {
    child.kill();
  }
});

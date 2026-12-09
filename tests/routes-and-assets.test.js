const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { AFRICAN_COUNTRIES } = require('../lib/business-rules');

const rootDir = path.resolve(__dirname, '..');

test('worker public assets stay synchronized with root pages and vendor bundle', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const indexPublic = fs.readFileSync(path.join(rootDir, 'public', 'index.html'), 'utf8');
  const adminRoot = fs.readFileSync(path.join(rootDir, 'admin.html'), 'utf8');
  const adminPublic = fs.readFileSync(path.join(rootDir, 'public', 'admin.html'), 'utf8');
  const historyRoot = fs.readFileSync(path.join(rootDir, 'withdrawal-history.html'), 'utf8');
  const historyPublic = fs.readFileSync(path.join(rootDir, 'public', 'withdrawal-history.html'), 'utf8');
  const vendorPublic = path.join(rootDir, 'public', 'vendor', 'supabase.js');

  assert.equal(indexPublic, indexRoot);
  assert.equal(adminPublic, adminRoot);
  assert.equal(historyPublic, historyRoot);
  assert.ok(fs.existsSync(vendorPublic), 'public/vendor/supabase.js must exist');
  assert.ok(!indexRoot.includes('microtasks.kazipulse.workers.dev'), 'index.html must not hardcode workers.dev host');
});

test('landing and workspace expose a replayable first-visit tour', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const serverSource = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');
  const workerSource = fs.readFileSync(path.join(rootDir, 'src', 'index.js'), 'utf8');

  assert.match(indexRoot, /driver\.js@1\.3\.1\/dist\/driver\.css/);
  assert.match(indexRoot, /driver\.js@1\.3\.1\/dist\/driver\.js\.iife\.js/);
  assert.match(indexRoot, /localStorage\.getItem\(tourStorageKey\)/);
  assert.match(indexRoot, /localStorage\.setItem\(tourStorageKey, 'true'\)/);
  assert.match(indexRoot, /onclick="startGuidedTour\(\)"/);
  for (const selector of [
    'tour-landing-header',
    'tour-landing-intro',
    'tour-landing-workflow',
    'tour-signup-card',
    'tour-workspace-header',
    'tour-active-session',
    'tour-featured-tasks',
    'tour-task-board-cta',
    'tour-referral-cta'
  ]) {
    assert.ok(indexRoot.includes(`id="${selector}"`), `tour target #${selector} must exist`);
  }
  assert.match(serverSource, /https:\/\/cdn\.jsdelivr\.net/);
  assert.match(workerSource, /https:\/\/cdn\.jsdelivr\.net/);
});

test('signup query link opens the account creation form', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    function openSignupFromUrl()');
  const end = indexRoot.indexOf('\n    function closeAuth()', start);
  assert.ok(start >= 0 && end > start, 'signup URL handler must exist');

  const calls = [];
  const context = {
    URLSearchParams,
    window: { location: { search: '?signup=1' } },
    openAuth: (mode) => calls.push(mode)
  };
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.openSignupFromUrl = openSignupFromUrl;`,
    context
  );
  context.openSignupFromUrl();
  assert.deepEqual(calls, ['signup']);

  context.window.location.search = '';
  context.openSignupFromUrl();
  assert.deepEqual(calls, ['signup']);
});

test('worker leaves admin route canonicalization to static asset handling', () => {
  const workerSource = fs.readFileSync(path.join(rootDir, 'src', 'index.js'), 'utf8');
  const start = workerSource.indexOf('function resolveAssetPathname(');
  const end = workerSource.indexOf('\n}', start) + 2;
  assert.ok(start >= 0 && end > start, 'worker asset path resolver must exist');

  const context = {};
  vm.runInNewContext(
    `${workerSource.slice(start, end)}\nthis.resolveAssetPathname = resolveAssetPathname;`,
    context
  );

  assert.equal(context.resolveAssetPathname('/admin'), '/admin');
  assert.equal(context.resolveAssetPathname('/admin/'), '/admin/');
  assert.equal(context.resolveAssetPathname('/admin.html'), '/admin.html');
  assert.equal(context.resolveAssetPathname('/invite/KP-TEST123'), '/');
  assert.equal(context.resolveAssetPathname('/other'), '/other');
});

test('task board shows paginated Available, In Progress, and Completed tabs', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

  for (const pageSize of [10, 20, 30]) {
    assert.match(indexRoot, new RegExp(`<option value="${pageSize}"`));
  }
  for (const [status, key] of [['available', 'available'], ['in-progress', 'inProgress'], ['completed', 'completed']]) {
    assert.match(indexRoot, new RegExp(`id="task-tab-${status}"[^>]*role="tab"[^>]*data-task-tab="${key}"`));
    assert.match(indexRoot, new RegExp(`id="task-panel-${status}"[^>]*role="tabpanel"[^>]*data-task-panel="${key}"`));
    assert.match(indexRoot, new RegExp(`id="tasks-${status}-list"`));
    assert.match(indexRoot, new RegExp(`id="task-next-${status}" onclick="changeTaskPage\\('${status === 'in-progress' ? 'inProgress' : status}', 1\\)"`));
  }
  assert.match(indexRoot, /id="task-status-tabs" role="tablist"[^>]*class="grid grid-cols-3/);
  assert.match(indexRoot, /id="task-panel-in-progress"[^>]*class="hidden /);
  assert.match(indexRoot, /id="task-panel-completed"[^>]*class="hidden /);
  assert.match(indexRoot, /per status/);
  assert.doesNotMatch(indexRoot, /<h3[^>]*>In Review<\/h3>/);
  assert.doesNotMatch(indexRoot, /featured-all-count|View All <span/);
  assert.match(indexRoot, /function handleTaskPageSize\(val\)[\s\S]*?resetTaskBoardPages\(\);[\s\S]*?renderTasksBoard\(\);/);
});

test('task status tabs update visible panels and support arrow-key navigation', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    function switchTaskTab(status)');
  const end = indexRoot.indexOf('\n    function renderTasksBoard()', start);
  assert.ok(start >= 0 && end > start, 'task tab helpers must exist');

  const tabs = ['available', 'inProgress', 'completed'].map((status) => ({
    dataset: { taskTab: status },
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    focus() { this.focused = true; }
  }));
  const panels = ['available', 'inProgress', 'completed'].map((status) => ({
    dataset: { taskPanel: status },
    classes: new Set(status === 'available' ? [] : ['hidden']),
    classList: {
      toggle(name, force) {
        if (force) this.panel.classes.add(name);
        else this.panel.classes.delete(name);
      }
    }
  }));
  panels.forEach((panel) => { panel.classList.panel = panel; });
  const context = {
    document: {
      querySelectorAll(selector) {
        return selector.includes('tabpanel') ? panels : tabs;
      }
    }
  };
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.switchTaskTab = switchTaskTab; this.handleTaskTabKeydown = handleTaskTabKeydown;`,
    context
  );

  assert.deepEqual(panels.map((panel) => panel.classes.has('hidden')), [false, true, true]);
  context.switchTaskTab('completed');
  assert.deepEqual(tabs.map((tab) => tab.attributes['aria-selected']), ['false', 'false', 'true']);
  assert.deepEqual(panels.map((panel) => panel.classes.has('hidden')), [true, true, false]);

  let prevented = false;
  context.handleTaskTabKeydown({
    currentTarget: tabs[0],
    key: 'ArrowRight',
    preventDefault() { prevented = true; }
  });
  assert.equal(prevented, true);
  assert.equal(tabs[1].focused, true);
  assert.equal(tabs[1].attributes['aria-selected'], 'true');
  assert.deepEqual(panels.map((panel) => panel.classes.has('hidden')), [true, false, true]);
});

test('tasks are grouped by unlock and completion state', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    function getTaskStatusGroups(taskEntries)');
  const end = indexRoot.indexOf('\n    function resetTaskBoardPages()', start);
  assert.ok(start >= 0 && end > start, 'task status grouping helper must exist');

  const context = {
    isTaskUnlocked: (task) => task.code === 'working' || task.code === 'completed'
  };
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.getTaskStatusGroups = getTaskStatusGroups;`,
    context
  );
  const groups = context.getTaskStatusGroups([
    { task: { code: 'available', status: 'Open' } },
    { task: { code: 'working', status: 'Open' } },
    { task: { code: 'completed', status: 'Completed' } }
  ]);

  assert.deepEqual(Array.from(groups.available, ({ task }) => task.code), ['available']);
  assert.deepEqual(Array.from(groups.inProgress, ({ task }) => task.code), ['working']);
  assert.deepEqual(Array.from(groups.completed, ({ task }) => task.code), ['completed']);
});

test('QA task list excludes completed work and falls back to unfinished tasks', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const helperStart = indexRoot.indexOf('    function getUnlockedQATasks()');
  const helperEnd = indexRoot.indexOf('\n    // --- Balance Dropdown Controls ---', helperStart);
  const renderStart = indexRoot.indexOf('    function renderQAChecklist()');
  const renderEnd = indexRoot.indexOf('\n    function selectClassificationOption(', renderStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, 'QA task filter must exist');
  assert.ok(renderStart >= 0 && renderEnd > renderStart, 'QA checklist renderer must exist');

  const makeTask = (code, status) => ({
    code,
    status,
    title: code,
    domain: 'General',
    prompt: 'Task prompt',
    options: [`${code} option`],
    rules: [],
    payoutUSD: 1
  });
  const state = {
    tasks: [
      makeTask('completed', 'Completed'),
      makeTask('locked', 'Open'),
      makeTask('work', 'Open')
    ],
    unlockedTaskCodes: { work: true },
    activeTaskCode: 'completed',
    selectedClassification: 'completed option',
    qaWrittenResponse: 'old response',
    checkedRules: { 0: true }
  };
  const elements = new Map();
  const context = {
    state,
    isTaskUnlocked: (task) => !!state.unlockedTaskCodes[task.code] || task.status === 'Completed',
    escapeHtml: (value) => value,
    updateQAWordCounterUI() {},
    updateQAPayoutSummary() {},
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, { textContent: '', innerHTML: '', value: '', disabled: false });
        return elements.get(id);
      }
    }
  };
  vm.runInNewContext(
    `${indexRoot.slice(helperStart, helperEnd)}\n${indexRoot.slice(renderStart, renderEnd)}\n` +
      'this.getUnlockedQATasks = getUnlockedQATasks; this.renderQAChecklist = renderQAChecklist;',
    context
  );

  assert.deepEqual(Array.from(context.getUnlockedQATasks(), ({ code }) => code), ['work']);
  context.renderQAChecklist();
  assert.equal(state.activeTaskCode, 'work');
  assert.equal(state.selectedClassification, 'work option');
  assert.equal(state.qaWrittenResponse, '');
  assert.match(elements.get('qa-task-switcher').innerHTML, /work/);
  assert.doesNotMatch(elements.get('qa-task-switcher').innerHTML, /completed|locked/);

  state.tasks = [makeTask('completed', 'Completed')];
  state.activeTaskCode = 'completed';
  context.renderQAChecklist();
  assert.equal(elements.get('qa-task-title').textContent, 'No unfinished tasks available');
  assert.equal(elements.get('qa-submit-button').disabled, true);
});

test('QA submission rejects locked or completed tasks before sending a request', async () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    async function submitQATask()');
  const end = indexRoot.indexOf('\n    function renderLedger()', start);
  assert.ok(start >= 0 && end > start, 'QA submission handler must exist');

  const state = {
    tasks: [
      { code: 'locked', status: 'Open' },
      { code: 'completed', status: 'Completed' }
    ],
    activeTaskCode: 'locked'
  };
  const notifications = [];
  let requestCount = 0;
  const context = {
    state,
    isTaskUnlocked: (task) => task.status === 'Completed',
    showToast: (...args) => notifications.push(args),
    apiRequest: async () => { requestCount += 1; },
    document: { getElementById: () => ({ focus() {} }) }
  };
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.submitQATask = submitQATask;`,
    context
  );

  await context.submitQATask();
  state.activeTaskCode = 'completed';
  await context.submitQATask();

  assert.equal(requestCount, 0);
  assert.deepEqual(notifications.map(([title]) => title), ['Task Not Started', 'Task Already Completed']);
});

test('task status panels show clear empty states', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.match(indexRoot, /<select id="task-domain-select" onchange="filterTasksByDomain\(this\.value\)"/);
  assert.doesNotMatch(indexRoot, /id="domain-filter-pills"/);
  const start = indexRoot.indexOf('    function renderTasksBoard()');
  const end = indexRoot.indexOf('\n    function handleTaskSearch(', start);
  assert.ok(start >= 0 && end > start, 'task board renderer must exist');

  const elements = new Map();
  for (const id of [
    'task-domain-select',
    'task-count-available', 'task-count-in-progress', 'task-count-completed',
    'tasks-available-list', 'tasks-in-progress-list', 'tasks-completed-list',
    'task-page-available', 'task-page-in-progress', 'task-page-completed',
    'task-prev-available', 'task-next-available',
    'task-prev-in-progress', 'task-next-in-progress',
    'task-prev-completed', 'task-next-completed'
  ]) {
    elements.set(id, { textContent: '', innerHTML: '', disabled: false });
  }

  const state = {
    tasks: [],
    selectedDomain: 'All',
    taskPages: { available: 1, inProgress: 1, completed: 1 },
    pageSize: 20
  };
  let filtered = [];
  let groups = { available: [], inProgress: [], completed: [] };
  const context = {
    state,
    document: { getElementById: (id) => elements.get(id) || null },
    escapeHtml: (value) => String(value).replace(/[&<>"']/g, (char) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[char]),
    getFilteredTasks: () => filtered,
    getTaskStatusGroups: () => groups,
    getBonusUnlockCodes: () => new Set(),
    buildCompactTaskRowHTML: () => '<article>Task</article>'
  };
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.renderTasksBoard = renderTasksBoard;`,
    context
  );

  context.renderTasksBoard();
  assert.match(elements.get('tasks-available-list').innerHTML, /No tasks are available yet/);
  assert.match(elements.get('task-domain-select').innerHTML, /<option value="All" selected>All<\/option>/);
  for (const domain of [
    'Surveys &amp; Research',
    'Investing, Compounding &amp; Risk',
    'Life Balance, Boundaries &amp; Restorative Joy',
    'Savings, Emergency Funds &amp; Goals',
    'Document OCR',
    'Geo &amp; Maps',
    'NLP &amp; Swahili QA',
    'Audio &amp; Speech',
    'Financial Habits, Mindsets &amp; Decision Trade-Offs',
    'Debt Management &amp; Credit Literacy',
    'Workplace Gratitude &amp; Recognition',
    'Social Connection &amp; Team Belonging',
    'Budgeting &amp; Cash Flow Planning',
    'Scam Prevention, Fees &amp; Consumer Protection',
    'Freelance, Side-Hustle &amp; Irregular Income',
    'Purpose, Craft &amp; Career Meaning',
    'Physical Vitality &amp; Workspace Ergonomics',
    'Inflation, Taxes &amp; Everyday Economics',
    'Personal Growth, Creativity &amp; Curiosity',
    'Composure, Resilience &amp; Emotional Agility',
    'Mindful Focus &amp; Cognitive Clarity'
  ]) {
    assert.ok(elements.get('task-domain-select').innerHTML.includes(domain), `${domain} must be available in the section dropdown`);
  }

  state.tasks = [{ code: 'working', status: 'Open' }];
  filtered = [{ task: state.tasks[0] }];
  groups = { available: [], inProgress: filtered, completed: [] };
  context.renderTasksBoard();
  assert.equal(elements.get('task-count-available').textContent, 0);
  assert.match(elements.get('tasks-available-list').innerHTML, /No available tasks match the current filters/);
});

test('dashboard omits the open task pool card', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

  assert.doesNotMatch(indexRoot, /Open Task Pool|kpi-open-count|kpi-open-pool|openPoolKES/);
  assert.match(indexRoot, /<!-- 3 KPI Cards -->[\s\S]*?grid-cols-2 lg:grid-cols-3/);
});

test('starter tasks offer a direct route to the task board', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const featuredTasksStart = indexRoot.indexOf('<h3 class="font-display text-base font-bold text-slate-900">Starter &amp; Priority Microtasks</h3>');
  const featuredTasksEnd = indexRoot.indexOf('<!-- Referral call-to-action -->', featuredTasksStart);
  assert.ok(featuredTasksStart >= 0 && featuredTasksEnd > featuredTasksStart, 'featured task card must exist');

  const featuredTasksCard = indexRoot.slice(featuredTasksStart, featuredTasksEnd);
  assert.match(featuredTasksCard, /id="featured-tasks-list"/);
  assert.match(featuredTasksCard, /onclick="switchView\('tasks'\)"[^>]*>[\s\S]*?Proceed to Task Board/);
});

test('referral code remains visible in the address bar', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.match(indexRoot, /function getAddressBarReferralCode\(/);
  assert.match(indexRoot, /function ensureAddressBarReferralCode\(code\)/);
  assert.match(indexRoot, /nextUrl\.pathname = `\/invite\/\$\{encodeURIComponent\(referralCode\)\}`/);
  assert.match(indexRoot, /ensureAddressBarReferralCode\(code\)/);
  assert.doesNotMatch(indexRoot, /else if \(window\.location\.pathname\.startsWith\(\/invite\//);
});

test('customer-facing balances and payout requests use USD', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const functionBody = (name, endMarker) => {
    const start = indexRoot.indexOf(`    function ${name}(`);
    const end = indexRoot.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start, `${name} function must exist`);
    return indexRoot.slice(start, end);
  };
  const taskRow = functionBody('buildCompactTaskRowHTML', '\n    function renderFeaturedTasks()');
  const balanceSync = functionBody('syncBalanceUI', '\n    function buildCompactTaskRowHTML(');
  const unlockModal = functionBody('openUnlockModal', '\n    function closeUnlockModal()');
  const qaSummary = functionBody('updateQAPayoutSummary', '\n    async function submitQATask()');
  const ledger = functionBody('renderLedger', '\n    // --- Manual payout request');
  const referralView = functionBody('renderReferralsView', '\n    async function copyReferralLink()');
  const creditModalStart = indexRoot.indexOf('<div id="unlock-modal"');
  const withdrawalModalStart = indexRoot.indexOf('<!-- MODAL 2: PAYOUT REQUEST');
  const creditModal = indexRoot.slice(creditModalStart, withdrawalModalStart);

  assert.match(indexRoot, /id="header-balance"[^>]*>\$0\.00/);
  assert.match(indexRoot, /id="kpi-balance"[^>]*>\$0\.00/);
  assert.doesNotMatch(indexRoot, /M-Pesa|Kenyan|Nairobi|KPLC|KRA|eTIMS/);
  assert.doesNotMatch(taskRow, /formatKES|\bKES\b/);
  assert.match(balanceSync, /formatUSD\(state\.balanceUSD\)/);
  assert.match(balanceSync, /modalAvailEl\.textContent = formatted/);
  assert.match(balanceSync, /headerCreditsEl\.textContent = taskSlotsLeft/);
  assert.match(balanceSync, /dropdownTotalEarnedEl\.textContent = `Total Earned: \$\{formatUSD\(state\.totalEarnedUSD\)\}`/);
  assert.doesNotMatch(balanceSync, /Task Credit Value/);
  assert.match(balanceSync, /kpiCreditsEl\.textContent = taskSlotsLeft/);
  assert.match(unlockModal, /modal-current-credits'\)\.textContent =\s*Math\.floor\(state\.creditBalance \/ CREDITS_PER_TASK_UNLOCK\)/);
  assert.doesNotMatch(qaSummary + ledger + referralView + creditModal, /formatKES|\bKES\b/);
  assert.match(indexRoot, /Amount to withdraw \(USD\)/);
  assert.match(indexRoot, /Local payout amounts are determined during manual processing/);
});

test('task payout scaling uses a $0.50 to $5.00 complexity range and $20 withdrawal minimum', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const serverSource = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');
  const migration = fs.readFileSync(
    path.join(rootDir, 'supabase', 'migrations', '20261208000000_expand_african_profiles_and_payouts.sql'),
    'utf8'
  );
  const start = indexRoot.indexOf('    const MIN_TASK_PAYOUT_USD = 0.50;');
  const end = indexRoot.indexOf('\n    let supabaseClient = null;', start);
  assert.ok(start >= 0 && end > start, 'pricing constants and helper must exist');

  const context = {};
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.scaleTaskPayoutUSD = scaleTaskPayoutUSD;`,
    context
  );

  assert.equal(context.scaleTaskPayoutUSD(0.1), 0.5);
  assert.equal(context.scaleTaskPayoutUSD(3), 5);
  assert.match(indexRoot, /MIN_WITHDRAWAL_USD = 20/);
  assert.match(indexRoot, /withdraw-amount-input" type="number" min="20"/);
  assert.match(indexRoot, /amount < MIN_WITHDRAWAL_USD/);
  assert.match(serverSource, /const MIN_WITHDRAWAL_USD = 20/);
  assert.match(serverSource, /amountUSD < MIN_WITHDRAWAL_USD/);
  assert.match(migration, /p_amount_usd < 20/);
});

test('wallet dropdown shows total task earnings separately from task slots', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    function syncBalanceUI(');
  const end = indexRoot.indexOf('\n    function buildCompactTaskRowHTML(', start);
  assert.ok(start >= 0 && end > start, 'balance synchronization function must exist');

  const elements = {};
  const context = {
    state: { balanceUSD: 0, totalEarnedUSD: 2463.65, creditBalance: 194, referrals: { earnedUSD: 0 } },
    CREDIT_PRICE_USD: 0.04,
    CREDITS_PER_TASK_UNLOCK: 2,
    formatUSD: (amount) => `$${Number(amount).toFixed(2)}`,
    document: {
      getElementById: (id) => (elements[id] = elements[id] || { textContent: '' })
    }
  };
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.syncBalanceUI = syncBalanceUI;`,
    context
  );

  context.syncBalanceUI();

  assert.equal(elements['dropdown-total-earned-display'].textContent, 'Total Earned: $2463.65');
  assert.equal(elements['header-credits-balance'].textContent, 97);
});

test('wallet menu opens the standalone withdrawal history page', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const historyPage = fs.readFileSync(path.join(rootDir, 'withdrawal-history.html'), 'utf8');
  const serverSource = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');

  assert.match(indexRoot, /<a href="\/withdrawal-history\.html" target="_blank" rel="noopener noreferrer"[^>]*>[\s\S]*?Withdrawal History[\s\S]*?<\/a>/);
  assert.doesNotMatch(indexRoot, /id="payout-history-section"|id="payout-history-list"/);
  assert.match(historyPage, /client\.auth\.getSession\(\)/);
  assert.match(historyPage, /Authorization: `Bearer \$\{session\.access_token\}`/);
  assert.match(serverSource, /app\.get\('\/withdrawal-history\.html'/);

  const start = historyPage.indexOf('    function renderWithdrawalHistory(requests)');
  const end = historyPage.indexOf('\n    async function loadWithdrawalHistory()', start);
  assert.ok(start >= 0 && end > start, 'standalone page history renderer must exist');

  const historyMessage = { textContent: '' };
  const historyList = { innerHTML: '' };
  const context = {
    historyMessage,
    historyList,
    setHistoryMessage: (message) => { historyMessage.textContent = message; },
    escapeHtml: (value) => String(value).replace(/[&<>"']/g, (char) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[char]),
    Date,
    Number
  };
  vm.runInNewContext(`${historyPage.slice(start, end)}\nthis.renderWithdrawalHistory = renderWithdrawalHistory;`, context);
  context.renderWithdrawalHistory([{
    status: 'Processing',
    payout_method: 'Mobile money',
    payout_currency: 'NGN',
    destination_details: 'Account 123456',
    amount_usd: 20,
    requested_at: '2026-12-01T10:00:00.000Z'
  }]);

  assert.match(historyList.innerHTML, /Mobile money • NGN/);
  assert.match(historyList.innerHTML, /Account 123456/);
  assert.match(historyList.innerHTML, /\$20\.00/);
  assert.match(historyList.innerHTML, /Processing/);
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

test('main and admin password controls toggle visibility accessibly', () => {
  const pages = [
    {
      source: fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8'),
      inputId: 'auth-password',
      endMarker: '\n    function setAuthMode('
    },
    {
      source: fs.readFileSync(path.join(rootDir, 'admin.html'), 'utf8'),
      inputId: 'admin-auth-password',
      endMarker: '\n    async function signInAdmin('
    }
  ];

  for (const { source, inputId, endMarker } of pages) {
    const start = source.indexOf('    function togglePasswordVisibility(');
    const end = source.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start, 'password visibility toggle must exist');

    const input = { type: 'password' };
    const attributes = {};
    const button = {
      textContent: 'Show',
      setAttribute: (name, value) => { attributes[name] = value; }
    };
    const context = {
      document: { getElementById: (id) => id === inputId ? input : null }
    };
    vm.runInNewContext(
      `${source.slice(start, end)}\nthis.togglePasswordVisibility = togglePasswordVisibility;`,
      context
    );

    context.togglePasswordVisibility(inputId, button);
    assert.equal(input.type, 'text');
    assert.equal(button.textContent, 'Hide');
    assert.equal(attributes['aria-label'], 'Hide password');
    assert.equal(attributes['aria-pressed'], 'true');

    context.togglePasswordVisibility(inputId, button);
    assert.equal(input.type, 'password');
    assert.equal(button.textContent, 'Show');
    assert.equal(attributes['aria-label'], 'Show password');
    assert.equal(attributes['aria-pressed'], 'false');
  }
});

test('main auth initialization restores sessions through the auth-state listener', async () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    async function initializeSupabaseAuth() {');
  const end = indexRoot.indexOf('\n    function formatUSD(', start);
  assert.ok(start >= 0 && end > start, 'initializeSupabaseAuth function must exist');

  let authStateListener;
  let getSessionCalls = 0;
  const scheduledCallbacks = [];
  const activations = [];
  const client = {
    auth: {
      getSession() {
        getSessionCalls += 1;
        throw new Error('Initialization should use the auth-state listener.');
      },
      onAuthStateChange(listener) {
        authStateListener = listener;
      }
    }
  };
  const context = {
    supabaseClient: null,
    supabaseInitializationError: '',
    authStateRevision: 0,
    passwordRecoveryInProgress: false,
    paystackMode: 'test',
    getPendingReferralCode() {},
    readJsonResponse: async () => ({
      supabaseUrl: 'https://example.supabase.co',
      supabaseAnonKey: 'test-anon-key',
      paystackMode: 'test'
    }),
    fetch: async () => ({ ok: true }),
    activateAuthenticatedSession: (...args) => activations.push(args),
    setAuthMessage() {},
    window: {
      supabase: { createClient: () => client },
      setTimeout: (callback) => scheduledCallbacks.push(callback)
    }
  };
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.initialize = initializeSupabaseAuth;`,
    context
  );

  await context.initialize();
  assert.equal(getSessionCalls, 0);
  assert.equal(typeof authStateListener, 'function');

  const session = { user: { id: 'user-1' } };
  authStateListener('INITIAL_SESSION', session);
  assert.equal(context.authStateRevision, 1);
  scheduledCallbacks.shift()();
  assert.equal(activations.length, 1);
  assert.equal(activations[0][0], session);
  assert.equal(activations[0][1], 1);
});

test('password recovery redirects to the current site and handles recovery links', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

  assert.match(indexRoot, /resetPasswordForEmail\(email,\s*\{\s*redirectTo: window\.location\.origin\s*\}\)/);
  assert.match(indexRoot, /const isLinkRecovery = event === 'PASSWORD_RECOVERY'[\s\S]*?openAuth\('recovery-link'\)/);
  assert.match(indexRoot, /authMode === 'recovery-link'[\s\S]*?auth\.updateUser\(\{ password \}\)/);
  assert.match(indexRoot, /recoverySent\s*\?\s*'Enter recovery code'/);
  assert.match(indexRoot, /open the reset link sent to it[\s\S]*?Enter recovery code/);
  assert.match(indexRoot, /authMode === 'recovery-verify'[\s\S]*?verifyOtp\([\s\S]*?type: 'recovery'/);
});

test('API errors preserve HTTP status for authentication handling', async () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    async function apiRequest(');
  const end = indexRoot.indexOf('\n    function setAuthMessage(', start);
  assert.ok(start >= 0 && end > start, 'apiRequest function must exist');

  const context = {
    supabaseClient: {
      auth: {
        getSession: async () => ({ data: { session: { access_token: 'test-token' } }, error: null })
      }
    },
    supabaseInitializationError: '',
    Headers,
    fetch: async () => ({ ok: false, status: 500 }),
    readJsonResponse: async () => ({ ok: false, error: 'Database session lookup failed.' })
  };
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.request = apiRequest;`,
    context
  );

  await assert.rejects(context.request('/api/me'), (error) => {
    assert.equal(error.message, 'Database session lookup failed.');
    assert.equal(error.status, 500);
    return true;
  });
});

test('main auth only clears a session after an unauthorized API response', async () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    async function activateAuthenticatedSession(');
  const end = indexRoot.indexOf('\n    async function refreshAccountData()', start);
  assert.ok(start >= 0 && end > start, 'activateAuthenticatedSession function must exist');

  async function activateWithError(status) {
    let signOutCalls = 0;
    const error = new Error('Database session lookup failed.');
    error.status = status;
    const context = {
      authStateRevision: 1,
      activeAuthUserId: null,
      apiRequest: async () => { throw error; },
      setAuthMessage() {},
      supabaseClient: {
        auth: {
          signOut: async () => {
            signOutCalls += 1;
            return { error: null };
          }
        }
      },
      document: {
        body: { classList: { add() {} } },
        getElementById: () => ({ classList: { add() {}, remove() {} } })
      }
    };
    vm.runInNewContext(
      `${indexRoot.slice(start, end)}\nthis.activate = activateAuthenticatedSession;`,
      context
    );

    await context.activate({ user: { id: 'user-1' } }, 1);
    return signOutCalls;
  }

  assert.equal(await activateWithError(500), 0);
  assert.equal(await activateWithError(401), 1);
});

test('main auth ignores account data loaded for an outdated session', async () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    async function activateAuthenticatedSession(');
  const end = indexRoot.indexOf('\n    async function refreshAccountData()', start);
  assert.ok(start >= 0 && end > start, 'activateAuthenticatedSession function must exist');

  const pendingRequests = {};
  const requestArguments = [];
  const context = {
    authStateRevision: 1,
    activeAuthUserId: null,
    apiRequest: (url, options, session) => {
      requestArguments.push([url, session]);
      return new Promise((resolve) => {
        pendingRequests[url] = resolve;
      });
    }
  };
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.activate = activateAuthenticatedSession;`,
    context
  );

  const session = { user: { id: 'old-user' } };
  const activation = context.activate(session, 1);
  assert.deepEqual(requestArguments.map(([url]) => url), ['/api/me', '/api/tasks']);
  assert.ok(requestArguments.every(([, boundSession]) => boundSession === session));

  context.authStateRevision = 2;
  pendingRequests['/api/me']({});
  pendingRequests['/api/tasks']({});
  await activation;
  assert.equal(context.activeAuthUserId, null);
});

test('admin auth restores and loads sessions through the auth-state listener', async () => {
  const adminRoot = fs.readFileSync(path.join(rootDir, 'admin.html'), 'utf8');
  const start = adminRoot.indexOf('    async function initializeAdminAuth() {');
  const end = adminRoot.indexOf('\n    function renderUsersTable()', start);
  assert.ok(start >= 0 && end > start, 'initializeAdminAuth function must exist');

  let authStateListener;
  let getSessionCalls = 0;
  const scheduledCallbacks = [];
  const loads = [];
  const client = {
    auth: {
      getSession() {
        getSessionCalls += 1;
        throw new Error('Initialization should use the auth-state listener.');
      },
      onAuthStateChange(listener) {
        authStateListener = listener;
      }
    }
  };
  const context = {
    adminSupabase: null,
    adminSupabaseInitializationError: '',
    adminAuthRevision: 0,
    adminState: { liveMode: false },
    window: {
      supabase: { createClient: () => client },
      setTimeout: (callback) => scheduledCallbacks.push(callback)
    },
    fetch: async () => ({ ok: true }),
    readJsonResponse: async () => ({
      supabaseUrl: 'https://example.supabase.co',
      supabaseAnonKey: 'test-anon-key'
    }),
    connectAndLoadAdminData: (revision) => loads.push(revision),
    document: {
      getElementById: () => ({ textContent: '' })
    }
  };
  vm.runInNewContext(
    `${adminRoot.slice(start, end)}\nthis.initialize = initializeAdminAuth;`,
    context
  );

  await context.initialize();
  assert.equal(getSessionCalls, 0);
  assert.equal(typeof authStateListener, 'function');

  authStateListener('INITIAL_SESSION', { user: { id: 'admin-1', email: 'admin@example.com' } });
  scheduledCallbacks.shift()();
  assert.deepEqual(loads, [1]);
});

test('admin role selection applies the server-provided permission preset', () => {
  const adminRoot = fs.readFileSync(path.join(rootDir, 'admin.html'), 'utf8');
  const start = adminRoot.indexOf('    function applyRolePermissionPreset()');
  const end = adminRoot.indexOf('\n    async function saveUserPermissions()', start);
  assert.ok(start >= 0 && end > start, 'role permission preset handler must exist');

  const roleSelect = { value: 'moderator' };
  const checkboxes = [
    { value: 'tasks:work', checked: false },
    { value: 'qa:review_submissions', checked: false },
    { value: 'admin:manage_users', checked: true }
  ];
  const notifications = [];
  const context = {
    adminState: {
      rolePermissionPresets: {
        moderator: ['tasks:work', 'qa:review_submissions']
      }
    },
    document: {
      getElementById: () => roleSelect,
      querySelectorAll: () => checkboxes
    },
    notify: (...args) => notifications.push(args)
  };
  vm.runInNewContext(
    `${adminRoot.slice(start, end)}\nthis.applyRolePermissionPreset = applyRolePermissionPreset;`,
    context
  );

  context.applyRolePermissionPreset();

  assert.deepEqual(checkboxes.map(({ checked }) => checked), [true, true, false]);
  assert.deepEqual(notifications, []);
});

test('admin account directory is responsive and exposes accessible bulk selection', () => {
  const adminRoot = fs.readFileSync(path.join(rootDir, 'admin.html'), 'utf8');
  const serverSource = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');

  assert.match(adminRoot, /id="admin-menu-toggle"[^>]*aria-controls="admin-header-actions"/);
  assert.match(adminRoot, /id="admin-header-actions"[\s\S]*?hidden md:flex/);
  assert.match(adminRoot, /<main class="w-full/);
  assert.doesNotMatch(adminRoot, /max-w-7xl/);
  assert.match(adminRoot, /grid grid-cols-1 xl:grid-cols-12/);
  assert.match(adminRoot, /grid grid-cols-1 gap-2 rounded-xl border p-2\.5 sm:p-3 md:grid-cols-12 md:items-center/);
  assert.match(adminRoot, /hidden md:grid grid-cols-12 gap-2 px-3/);
  assert.match(adminRoot, /font-bold text-base text-slate-900/);
  assert.match(adminRoot, /font-mono text-sm text-slate-600/);
  assert.match(adminRoot, /font-mono text-xs font-extrabold uppercase \$\{statusClass\}/);
  assert.match(adminRoot, /id="select-all-users"[^>]*onchange="toggleSelectAllUsers\(this\.checked\)"/);
  assert.match(adminRoot, /selectAll\.indeterminate = selectedVisibleCount > 0 && selectedVisibleCount < filtered\.length/);
  assert.match(adminRoot, /id="bulk-action-bar"[^>]*fixed/);
  assert.match(adminRoot, /id="bulk-action-select"/);
  assert.match(adminRoot, /window\.confirm\([\s\S]*?Permanently delete/);
  assert.match(adminRoot, /Clear selection/);
  assert.match(serverSource, /app\.delete\([\s\S]*?\/api\/admin\/users\/:userId/);
  assert.match(serverSource, /You cannot delete your own administrator account/);
  assert.match(serverSource, /auth\.admin\.deleteUser\(user\.id\)/);
});

test('admin bulk actions report per-account failures and require delete confirmation', async () => {
  const adminRoot = fs.readFileSync(path.join(rootDir, 'admin.html'), 'utf8');
  const start = adminRoot.indexOf('    async function runBulkAction()');
  const end = adminRoot.indexOf('\n    function selectUser(', start);
  assert.ok(start >= 0 && end > start, 'bulk action handler must exist');

  const userA = { id: 'user-a', email: 'a@example.com', account_status: 'suspended' };
  const userB = { id: 'user-b', email: 'b@example.com', account_status: 'active' };
  const elements = {
    'bulk-action-select': { value: 'activate' },
    'bulk-action-button': { disabled: false, textContent: '' }
  };
  const requests = [];
  const notifications = [];
  let renderCount = 0;
  const context = {
    adminState: {
      liveMode: true,
      bulkActionBusy: false,
      users: [userA, userB],
      selectedUserIds: new Set(['user-a', 'user-b']),
      selectedUserId: 'user-a'
    },
    document: {
      getElementById: (id) => elements[id],
      querySelectorAll: () => []
    },
    window: { confirm: () => true, location: { origin: 'https://admin.example' } },
    getHeaders: async () => ({ Authorization: 'Bearer test' }),
    getBaseUrl: () => 'https://admin.example',
    fetch: async (url, options) => {
      requests.push([url, options]);
      return url.includes('user-a')
        ? { ok: true, status: 200, json: async () => ({ ok: true, user: { account_status: 'active' } }) }
        : { ok: false, status: 403, json: async () => ({ ok: false, error: 'Forbidden' }) };
    },
    readJsonResponse: async (response) => response.json(),
    renderBulkActionBar: () => {},
    renderAll: () => { renderCount += 1; },
    notify: (...args) => notifications.push(args),
    encodeURIComponent,
    Set
  };
  vm.runInNewContext(
    `${adminRoot.slice(start, end)}\nthis.runBulkAction = runBulkAction;`,
    context
  );

  await context.runBulkAction();

  assert.equal(requests.length, 2);
  assert.equal(requests[0][1].method, 'POST');
  assert.equal(JSON.parse(requests[0][1].body).action, 'activate');
  assert.equal(context.adminState.users[0].account_status, 'active');
  assert.equal(context.adminState.selectedUserIds.has('user-a'), false);
  assert.equal(context.adminState.selectedUserIds.has('user-b'), true);
  assert.equal(context.adminState.bulkActionBusy, false);
  assert.equal(renderCount, 1);
  assert.equal(notifications[0][0], 'Bulk Action Partially Completed');

  elements['bulk-action-select'].value = 'delete';
  context.window.confirm = () => false;
  requests.length = 0;
  await context.runBulkAction();
  assert.equal(requests.length, 0, 'canceling destructive confirmation must not issue requests');
  assert.equal(context.adminState.selectedUserIds.has('user-b'), true);
});

test('unlocked Work tasks lead the queue with the active task first', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    function getFilteredTasks() {');
  const end = indexRoot.indexOf('\n    function renderTasksBoard()', start);
  assert.ok(start >= 0 && end > start, 'getFilteredTasks function must exist');

  const context = {
    state: {
      tasks: [
        { code: 'locked', title: 'Locked', domain: 'General', estMinutes: 3, payoutUSD: 1, status: 'Open' },
        { code: 'other-work', title: 'Other work', domain: 'General', estMinutes: 3, payoutUSD: 1, status: 'Open' },
        { code: 'active-work', title: 'Active work', domain: 'General', estMinutes: 3, payoutUSD: 1, status: 'Open' },
        { code: 'completed', title: 'Completed', domain: 'General', estMinutes: 3, payoutUSD: 1, status: 'Completed' }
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
        { code: 'starter', title: 'Starter', domain: 'General', estMinutes: 3, payoutUSD: 1, status: 'Open' },
        { code: 'bonus-1', title: 'Bonus 1', domain: 'General', estMinutes: 3, payoutUSD: 1, status: 'Open' },
        { code: 'bonus-2', title: 'Bonus 2', domain: 'General', estMinutes: 3, payoutUSD: 1, status: 'Open' },
        { code: 'bonus-3', title: 'Bonus 3', domain: 'General', estMinutes: 3, payoutUSD: 1, status: 'Open' },
        { code: 'later', title: 'Later', domain: 'General', estMinutes: 3, payoutUSD: 1, status: 'Open' }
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

test('starting a task uses the existing access route and opens its checklist', async () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    async function handleTaskAction(');
  const end = indexRoot.indexOf('\n    function openUnlockModal(', start);
  assert.ok(start >= 0 && end > start, 'task action handler must exist');

  const state = {
    tasks: [{ code: 'first-task', title: 'First Task', options: ['A', 'B'] }],
    unlockedTaskCodes: {},
    creditBalance: 6,
    taskPages: { available: 3, inProgress: 2, completed: 1 },
    activeTaskCode: '',
    selectedClassification: '',
    qaWrittenResponse: 'old response',
    checkedRules: { old: true }
  };
  const elements = {};
  const openedViews = [];
  const requests = [];
  const context = {
    state,
    CREDITS_PER_TASK_UNLOCK: 2,
    isTaskUnlocked: (task) => state.unlockedTaskCodes[task.code] === true,
    resetTaskBoardPages: () => { state.taskPages = { available: 1, inProgress: 1, completed: 1 }; },
    apiRequest: async (url, options) => {
      requests.push({ url, options });
      return { creditBalance: 4 };
    },
    syncBalanceUI() {},
    renderFeaturedTasks() {},
    showToast() {},
    renderTasksBoard() {},
    switchView: (view) => openedViews.push(view),
    document: {
      getElementById: (id) => (elements[id] = elements[id] || { textContent: '' })
    }
  };
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.handleTaskAction = handleTaskAction;`,
    context
  );

  await context.handleTaskAction('first-task');

  assert.equal(state.creditBalance, 4);
  assert.equal(state.unlockedTaskCodes['first-task'], true);
  assert.equal(state.activeTaskCode, 'first-task');
  assert.equal(state.taskPages.available, 1);
  assert.equal(state.taskPages.inProgress, 1);
  assert.equal(state.taskPages.completed, 1);
  assert.equal(requests[0].url, '/api/tasks/unlock');
  assert.equal(JSON.parse(requests[0].options.body).taskCode, 'first-task');
  assert.deepEqual(openedViews, ['checklist']);
  assert.equal(elements['active-banner-title'].textContent, 'First Task');
});

test('insufficient credits keep a locked task available', async () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    async function handleTaskAction(');
  const end = indexRoot.indexOf('\n    function openUnlockModal(', start);
  const state = {
    tasks: [{ code: 'first-task', title: 'First Task', options: ['A', 'B'] }],
    unlockedTaskCodes: {},
    creditBalance: 0,
    activeTaskCode: '',
    taskPages: { available: 1, inProgress: 1, completed: 1 }
  };
  const openedViews = [];
  let unlockPromptOpened = false;
  const context = {
    state,
    isTaskUnlocked: () => false,
    resetTaskBoardPages: () => { state.taskPages = { available: 1, inProgress: 1, completed: 1 }; },
    apiRequest: async () => {
      throw new Error('INSUFFICIENT_CREDITS');
    },
    openUnlockModal: (depleted) => { unlockPromptOpened = depleted; },
    showToast() {},
    syncBalanceUI() {},
    renderFeaturedTasks() {},
    renderTasksBoard() {},
    switchView: (view) => openedViews.push(view),
    document: {
      getElementById: () => ({ textContent: '' })
    }
  };
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.handleTaskAction = handleTaskAction;`,
    context
  );

  await context.handleTaskAction('first-task');

  assert.equal(unlockPromptOpened, true);
  assert.equal(state.unlockedTaskCodes['first-task'], undefined);
  assert.equal(state.activeTaskCode, '');
  assert.deepEqual(openedViews, []);
});

test('signup bonus starter unlock is charged so bonus credits allow three tasks', () => {
  const migration = fs.readFileSync(
    path.join(rootDir, 'supabase', 'migrations', '20261205020900_charge_starter_task_unlock.sql'),
    'utf8'
  );

  assert.match(migration, /drop trigger if exists profiles_grant_free_starter_task/);
  assert.match(migration, /set credit_balance = profile\.credit_balance - 2/);
  assert.match(migration, /set credits_spent = 2/);
  assert.match(migration, /delete from public\.task_unlocks/);
});

test('town ticker is not rendered', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

  assert.doesNotMatch(indexRoot, /town-ticker|townTickerScroll|data-town=/);
});

test('signup supports every African country and saves the country on the profile', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const businessRules = fs.readFileSync(path.join(rootDir, 'lib', 'business-rules.js'), 'utf8');
  const migration = fs.readFileSync(
    path.join(rootDir, 'supabase', 'migrations', '20261208000000_expand_african_profiles_and_payouts.sql'),
    'utf8'
  );
  const countryArray = indexRoot.match(/const AFRICAN_COUNTRIES = (\[[\s\S]*?\]);/);
  assert.ok(countryArray, 'signup country list must exist');
  const countries = vm.runInNewContext(countryArray[1]);

  assert.equal(countries.length, 54);
  assert.equal(new Set(countries).size, 54);
  assert.deepEqual(Array.from(countries), AFRICAN_COUNTRIES);
  assert.match(indexRoot, /<select id="auth-country"[^>]*required/);
  assert.match(indexRoot, /full_name: fullName,[\s\S]*country,/);
  assert.match(indexRoot, /AFRICAN_COUNTRIES\.includes\(country\)/);
  assert.match(businessRules, /const AFRICAN_COUNTRIES = \[/);
  assert.match(migration, /add column if not exists country text/);
  assert.match(migration, /country, domain, referral_code/);
});

test('payout settings use country-specific methods and omit unrelated profile fields', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const serverSource = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');
  const payoutMigration = fs.readFileSync(
    path.join(rootDir, 'supabase', 'migrations', '20261209000000_add_profile_payout_preferences.sql'),
    'utf8'
  );
  const profileStart = indexRoot.indexOf('<section id="view-profile"');
  const profileEnd = indexRoot.indexOf('</section>', profileStart);
  const profileMarkup = indexRoot.slice(profileStart, profileEnd);
  const profileRouteStart = serverSource.indexOf("'/api/profile'");
  const profileRouteEnd = serverSource.indexOf("'/api/tasks'", profileRouteStart);
  const profileRoute = serverSource.slice(profileRouteStart, profileRouteEnd);

  assert.ok(profileStart >= 0 && profileEnd > profileStart, 'payout settings section must exist');
  assert.match(profileMarkup, /id="profile-country"[^>]*onchange="updateProfilePayoutOptions\(true\)"/);
  assert.match(profileMarkup, /id="profile-payout-option"/);
  assert.match(profileMarkup, /id="profile-payout-destination-fields"/);
  assert.match(profileMarkup, /Save Payout Details/);
  assert.doesNotMatch(profileMarkup, /profile-name|profile-email|profile-domain|Task Slot Top-Ups|KAZIPULSE PROFILE/);
  assert.match(profileRoute, /AFRICAN_PAYOUT_OPTIONS_BY_COUNTRY\[country\]/);
  assert.match(profileRoute, /payout_option_id: payoutOptionId/);
  assert.match(profileRoute, /payout_destination_fields: normalizedFields/);
  assert.match(payoutMigration, /add column if not exists payout_option_id text/);
  assert.match(payoutMigration, /add column if not exists payout_destination_fields jsonb/);
});

test('manual payout requests use USD balances and include local destination preferences', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const serverSource = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');
  const adminRoot = fs.readFileSync(path.join(rootDir, 'admin.html'), 'utf8');
  const migration = fs.readFileSync(
    path.join(rootDir, 'supabase', 'migrations', '20261208000000_expand_african_profiles_and_payouts.sql'),
    'utf8'
  );
  const payoutRouteStart = serverSource.indexOf("'/api/payouts/request'");
  const payoutRouteEnd = serverSource.indexOf("'/api/admin/users'", payoutRouteStart);
  const payoutRoute = serverSource.slice(payoutRouteStart, payoutRouteEnd);

  assert.doesNotMatch(indexRoot, /id="payout-currency"/);
  assert.doesNotMatch(indexRoot, /id="payout-destination-details"/);
  assert.match(indexRoot, /id="payout-option"/);
  assert.match(indexRoot, /id="payout-destination-fields"/);
  assert.match(indexRoot, /payoutOptionsByCountry = config\.payoutOptionsByCountry/);
  assert.match(indexRoot, /max="769230\.76"/);
  assert.match(indexRoot, /amountUSD: amount/);
  assert.match(payoutRoute, /payoutOptionId/);
  assert.match(payoutRoute, /countryOptions\.methods\.find/);
  assert.match(payoutRoute, /p_payout_currency: countryOptions\.currency/);
  assert.match(payoutRoute, /amountUSD > profile\.wallet_usd/);
  assert.match(payoutRoute, /amountUSD > 769230\.76/);
  assert.match(serverSource, /amount_usd,payout_currency,payout_method,destination_details/);
  assert.match(serverSource, /payoutOptionsByCountry: AFRICAN_PAYOUT_OPTIONS_BY_COUNTRY/);
  assert.match(adminRoot, /p\.payout_method/);
  assert.match(adminRoot, /p\.destination_details/);
  assert.match(migration, /add column if not exists wallet_usd/);
  assert.match(migration, /add column if not exists payout_usd/);
  assert.match(migration, /create trigger task_catalog_sync_payout_usd/);
  assert.match(migration, /p_amount_usd > 769230\.76/);
  assert.match(migration, /wallet_usd = wallet_usd - p_amount_usd/);
  assert.match(migration, /payout_currency, payout_method, destination_details/);
});

test('Credit checkout has one PAY button and clearly shows accepted methods', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const paymentOptions = indexRoot.match(/<div id="paystack-payment-options"[\s\S]*?<\/div>/);

  assert.ok(paymentOptions);
  assert.match(indexRoot, /max-w-2xl w-full max-h-\[90vh\]/);
  assert.equal((paymentOptions[0].match(/class="[^"]*payment-method-option/g) || []).length, 1);
  assert.match(paymentOptions[0], /id="paystack-pay-button" onclick="initiatePaystackCreditCheckout\(\)"[^>]*>\s*PAY\s*<\/button>/);
  assert.match(paymentOptions[0], /text-lg font-extrabold text-emerald-700[\s\S]*?<svg aria-hidden="true" class="h-5 w-5"/);
  assert.match(paymentOptions[0], /Mobile money[\s\S]*?<span aria-hidden="true" class="text-slate-500">\|<\/span>/);
  assert.match(paymentOptions[0], /<svg aria-hidden="true" class="h-4 w-4 text-slate-700"[\s\S]*?Card/);
  assert.match(indexRoot, /\.payment-method-option\s*\{[^}]*color:\s*#fff;/);
});

test('Task Slot checkout converts slots to the existing credits API payload', async () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    async function initiatePaystackCreditCheckout()');
  const end = indexRoot.indexOf('\n    // --- QA Checklist Workbench', start);
  assert.ok(start >= 0 && end > start, 'checkout handler must exist');

  const requests = [];
  const context = {
    CREDITS_PER_TASK_UNLOCK: 2,
    MIN_CREDIT_DEPOSIT: 50,
    CREDIT_PRICE_USD: 0.04,
    paymentCheckoutInProgress: false,
    paystackPublicKey: 'pk_test_example',
    document: {
      getElementById: (id) => id === 'deposit-credits-input' ? { value: '25' } : null
    },
    setPaymentLoading() {},
    showToast() {},
    apiRequest: async (url, options) => {
      requests.push({ url, options });
      return { accessCode: 'access-code', reference: 'payment-reference', pricing: { credits: 50 } };
    },
    sessionStorage: { setItem() {} },
    window: {
      PaystackPop: class {
        resumeTransaction() {}
      }
    }
  };
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.initiatePaystackCreditCheckout = initiatePaystackCreditCheckout;`,
    context
  );

  await context.initiatePaystackCreditCheckout();

  assert.match(indexRoot, /Task Slots \(Min\. 25\)/);
  assert.equal(requests[0].url, '/api/paystack/initialize');
  assert.deepEqual(JSON.parse(requests[0].options.body), { credits: 50 });
});

test('Credit checkout uses the Paystack popup InlineJS flow', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const serverSource = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');
  const workerSource = fs.readFileSync(path.join(rootDir, 'src', 'index.js'), 'utf8');

  assert.match(indexRoot, /<script src="https:\/\/js\.paystack\.co\/v2\/inline\.js" defer><\/script>/);
  assert.match(indexRoot, /new window\.PaystackPop\(\)/);
  assert.match(indexRoot, /popup\.resumeTransaction\(initialized\.accessCode/);
  assert.match(indexRoot, /id="payment-loading-overlay"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(indexRoot, /class="payment-spinner"/);
  assert.match(indexRoot, /\.payment-modal-backdrop\.is-open \.payment-modal-panel/);
  assert.match(indexRoot, /\.payment-spinner::before[\s\S]*?animation: none/);
  assert.match(indexRoot, /if \(paymentCheckoutInProgress\) return;/);
  assert.match(indexRoot, /setPaymentLoading\(true, 'Confirming your payment and adding your Task Slots/);
  assert.match(indexRoot, /let paymentCallbackHandled = false/);
  assert.doesNotMatch(indexRoot, /window\.location\.assign\(authorizationUrl\.href\)/);
  assert.match(serverSource, /channels:\s*\['card',\s*'mobile_money'\]/);
  assert.match(serverSource, /!checkout\.access_code/);
  assert.match(serverSource, /frameSrc:\s*\["'self'",\s*'https:\/\/checkout\.paystack\.com'\]/);
  assert.match(workerSource, /frame-src 'self' https:\/\/checkout\.paystack\.com/);
});

test('payment verification only alerts for failed payments and clears abandoned attempts', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const start = indexRoot.indexOf('    function handlePaymentVerificationError(');
  const end = indexRoot.indexOf('\n    function getDiscountRateForCredits(', start);
  assert.ok(start >= 0 && end > start, 'payment verification error handler must exist');

  const notifications = [];
  const removedKeys = [];
  const context = {
    sessionStorage: { removeItem: (key) => removedKeys.push(key) },
    showToast: (...args) => notifications.push(args)
  };
  vm.runInNewContext(
    `${indexRoot.slice(start, end)}\nthis.handlePaymentVerificationError = handlePaymentVerificationError;`,
    context
  );

  context.handlePaymentVerificationError({
    status: 409,
    message: 'Payment is not complete (status: abandoned).'
  });
  assert.deepEqual(notifications, []);
  assert.deepEqual(removedKeys, ['kp_pending_paystack_reference']);

  context.handlePaymentVerificationError({
    status: 409,
    message: 'Payment is not complete (status: failed).'
  });
  assert.deepEqual(notifications, [[
    'Payment Failed',
    'Paystack could not complete your payment. No Task Slots were added.',
    'error'
  ]]);
  assert.deepEqual(removedKeys, ['kp_pending_paystack_reference', 'kp_pending_paystack_reference']);
});

test('Task board tour tip aligns with its button', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

  assert.match(indexRoot, /element: '#tour-task-board-cta',\s*popover:\s*\{[\s\S]*?side: 'top',\s*align: 'start'/);
});

test('Payment verification refreshes an expired session and keeps a pending reference for sign-in recovery', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

  assert.match(indexRoot, /response\.status === 401[\s\S]*?auth\.refreshSession\(\)/);
  assert.match(indexRoot, /refreshedSession\.user\.id === session\.user\.id/);
  assert.match(indexRoot, /sessionStorage\.setItem\('kp_pending_paystack_reference', initialized\.reference\)/);
  assert.match(indexRoot, /sessionStorage\.getItem\('kp_pending_paystack_reference'\)/);
  assert.match(indexRoot, /handlePaymentVerificationError\(error\)/);
  assert.doesNotMatch(indexRoot, /Payment Verification Pending|Sign In to Verify Payment/);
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
      PAYSTACK_PUBLIC_KEY: process.env.PAYSTACK_PUBLIC_KEY || 'pk_test_00000000000000000000000000000000',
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

    for (const route of ['/', '/admin', '/admin.html', '/withdrawal-history', '/withdrawal-history.html', '/invite', '/invite/KP-TEST123']) {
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
    assert.ok(config.payoutOptionsByCountry.Kenya);

    const notFoundRes = await fetch(`${baseUrl}/api/unknown`);
    assert.equal(notFoundRes.status, 404);
    assert.match(notFoundRes.headers.get('content-type') || '', /application\/json/);
    assert.deepEqual(await notFoundRes.json(), { ok: false, error: 'API endpoint not found.' });
  } finally {
    child.kill();
  }
});

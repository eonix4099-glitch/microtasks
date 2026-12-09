const test = require('node:test');
const assert = require('node:assert/strict');
const {
  AFRICAN_COUNTRIES,
  AFRICAN_PAYOUT_CURRENCIES,
  AFRICAN_PAYOUT_OPTIONS_BY_COUNTRY,
  calculateCreditBundlePricing,
  countWords,
  shuffleTaskQueueForUser
} = require('../lib/business-rules');

test('exposes all African countries and local payout currencies', () => {
  assert.equal(AFRICAN_COUNTRIES.length, 54);
  assert.equal(new Set(AFRICAN_COUNTRIES).size, 54);
  assert.ok(AFRICAN_PAYOUT_CURRENCIES.includes('NGN'));
  assert.ok(AFRICAN_PAYOUT_CURRENCIES.includes('ZAR'));
});

test('exposes country-specific payout options for all African countries', () => {
  assert.equal(Object.keys(AFRICAN_PAYOUT_OPTIONS_BY_COUNTRY).length, 54);
  for (const country of AFRICAN_COUNTRIES) {
    const options = AFRICAN_PAYOUT_OPTIONS_BY_COUNTRY[country];
    assert.ok(options, `${country} must have payout options`);
    assert.ok(AFRICAN_PAYOUT_CURRENCIES.includes(options.currency), `${country} currency must be supported`);
    assert.ok(options.methods.some((method) => method.id === 'bank-transfer'));
    assert.ok(options.methods.every((method) =>
      method.id && method.label && method.category && Array.isArray(method.fields) && method.fields.length
    ));
  }
  const kenyaOptions = AFRICAN_PAYOUT_OPTIONS_BY_COUNTRY.Kenya.methods.map((method) => method.label);
  assert.ok(kenyaOptions.includes('M-Pesa'));
  assert.ok(kenyaOptions.includes('Airtel Money'));
  assert.ok(kenyaOptions.includes('Bank transfer'));
});

test('calculates credit bundle pricing and applicable discounts', () => {
  assert.deepEqual(calculateCreditBundlePricing(50), {
    credits: 50, discountPercent: 0, amountUSD: 2, amountKES: 260, amountSubunits: 26000
  });
  assert.deepEqual(calculateCreditBundlePricing(100), {
    credits: 100, discountPercent: 10, amountUSD: 3.6, amountKES: 468, amountSubunits: 46800
  });
  assert.deepEqual(calculateCreditBundlePricing(200), {
    credits: 200, discountPercent: 20, amountUSD: 6.4, amountKES: 832, amountSubunits: 83200
  });
  assert.throws(() => calculateCreditBundlePricing(49), /Minimum credit purchase/);
  assert.throws(() => calculateCreditBundlePricing(2147483648), /Maximum credit purchase/);
  assert.throws(() => calculateCreditBundlePricing(Number.MAX_SAFE_INTEGER + 1), /Maximum credit purchase/);
});

test('counts whitespace-delimited justification words', () => {
  assert.equal(countWords(' one   two\nthree '), 3);
  assert.equal(countWords(' \n '), 0);
});

test('shuffles task order consistently per user without changing the shared catalog', () => {
  const tasks = Array.from({ length: 10 }, (_, index) => ({ code: `task-${index}` }));
  const originalCodes = tasks.map(({ code }) => code);

  const firstUserQueue = shuffleTaskQueueForUser(tasks, 'user-one');
  const secondUserQueue = shuffleTaskQueueForUser(tasks, 'user-two');

  assert.deepEqual(
    shuffleTaskQueueForUser(tasks, 'user-one').map(({ code }) => code),
    firstUserQueue.map(({ code }) => code)
  );
  assert.notDeepEqual(
    firstUserQueue.map(({ code }) => code),
    secondUserQueue.map(({ code }) => code)
  );
  assert.deepEqual(tasks.map(({ code }) => code), originalCodes);
  assert.throws(() => shuffleTaskQueueForUser(tasks, ''), /user ID is required/);
});

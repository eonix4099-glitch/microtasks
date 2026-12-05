const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateCreditBundlePricing,
  countWords,
  normalizeKenyanPhone,
  shuffleTaskQueueForUser
} = require('../lib/business-rules');

test('normalizes valid Kenyan phone numbers and rejects invalid input', () => {
  assert.equal(normalizeKenyanPhone('0712 345 678'), '+254712345678');
  assert.equal(normalizeKenyanPhone('254722345678'), '+254722345678');
  assert.equal(normalizeKenyanPhone('+254 733 345 678'), '+254733345678');
  assert.equal(normalizeKenyanPhone('12345'), null);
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

const KES_PER_USD = 130;
const CREDIT_PRICE_USD = 0.04;
const MIN_CREDIT_DEPOSIT = 50;
const MAX_CREDIT_DEPOSIT = 2147483647;

const AFRICAN_COUNTRIES = [
  'Algeria', 'Angola', 'Benin', 'Botswana', 'Burkina Faso', 'Burundi', 'Cabo Verde',
  'Cameroon', 'Central African Republic', 'Chad', 'Comoros', 'Cote d\'Ivoire',
  'Democratic Republic of the Congo', 'Djibouti', 'Egypt', 'Equatorial Guinea',
  'Eritrea', 'Eswatini', 'Ethiopia', 'Gabon', 'Gambia', 'Ghana', 'Guinea',
  'Guinea-Bissau', 'Kenya', 'Lesotho', 'Liberia', 'Libya', 'Madagascar', 'Malawi',
  'Mali', 'Mauritania', 'Mauritius', 'Morocco', 'Mozambique', 'Namibia', 'Niger',
  'Nigeria', 'Republic of the Congo', 'Rwanda', 'Sao Tome and Principe', 'Senegal',
  'Seychelles', 'Sierra Leone', 'Somalia', 'South Africa', 'South Sudan', 'Sudan',
  'Tanzania', 'Togo', 'Tunisia', 'Uganda', 'Zambia', 'Zimbabwe'
];

const AFRICAN_PAYOUT_CURRENCIES = [
  'AOA', 'BIF', 'BWP', 'CDF', 'CVE', 'DJF', 'DZD', 'EGP', 'ERN', 'ETB', 'GHS',
  'GMD', 'GNF', 'KES', 'KMF', 'LRD', 'LSL', 'LYD', 'MAD', 'MGA', 'MRU', 'MUR',
  'MWK', 'MZN', 'NAD', 'NGN', 'RWF', 'SCR', 'SDG', 'SLE', 'SOS', 'SSP', 'STN',
  'SZL', 'TND', 'TZS', 'UGX', 'XAF', 'XOF', 'ZAR', 'ZMW', 'ZWG'
];

function countWords(text) {
  const cleaned = String(text || '').trim();
  return cleaned ? cleaned.split(/\s+/).filter(Boolean).length : 0;
}

function shuffleTaskQueueForUser(tasks, userId) {
  const userKey = String(userId || '').trim();
  if (!userKey) throw new Error('A user ID is required to shuffle the task queue.');

  const hashTask = (taskCode) => {
    let hash = 2166136261;
    const value = `${userKey}:${taskCode}`;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  };

  return [...tasks].sort((left, right) => {
    const leftHash = hashTask(left.code);
    const rightHash = hashTask(right.code);
    if (leftHash !== rightHash) return leftHash < rightHash ? -1 : 1;
    return left.code < right.code ? -1 : left.code > right.code ? 1 : 0;
  });
}

function calculateCreditBundlePricing(credits) {
  const qty = Math.floor(Number(credits));
  if (!Number.isFinite(qty) || qty < MIN_CREDIT_DEPOSIT) {
    throw new Error(`Minimum credit purchase is ${MIN_CREDIT_DEPOSIT} credits.`);
  }
  if (!Number.isSafeInteger(qty) || qty > MAX_CREDIT_DEPOSIT) {
    throw new Error(`Maximum credit purchase is ${MAX_CREDIT_DEPOSIT} credits.`);
  }
  const discountPercent = qty >= 200 ? 20 : qty >= 100 ? 10 : 0;
  const amountUSD = Number((qty * CREDIT_PRICE_USD * (1 - discountPercent / 100)).toFixed(2));
  const amountKES = Number((amountUSD * KES_PER_USD).toFixed(2));
  const amountSubunits = Math.round(amountKES * 100);
  if (!Number.isSafeInteger(amountSubunits)) {
    throw new Error('Credit purchase amount is outside the supported range.');
  }
  return {
    credits: qty,
    discountPercent,
    amountUSD,
    amountKES,
    amountSubunits
  };
}

module.exports = {
  AFRICAN_COUNTRIES,
  AFRICAN_PAYOUT_CURRENCIES,
  calculateCreditBundlePricing,
  countWords,
  shuffleTaskQueueForUser
};

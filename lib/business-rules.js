const KES_PER_USD = 130;
const CREDIT_PRICE_USD = 0.04;
const MIN_CREDIT_DEPOSIT = 50;
const MAX_CREDIT_DEPOSIT = 2147483647;

function normalizeKenyanPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!/^(?:254|0)?[17]\d{8}$/.test(digits)) return null;
  if (digits.startsWith('254')) return `+${digits}`;
  if (digits.startsWith('0')) return `+254${digits.slice(1)}`;
  return `+254${digits}`;
}

function countWords(text) {
  const cleaned = String(text || '').trim();
  return cleaned ? cleaned.split(/\s+/).filter(Boolean).length : 0;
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
  calculateCreditBundlePricing,
  countWords,
  normalizeKenyanPhone
};

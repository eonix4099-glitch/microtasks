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

const bankTransferFields = [
  { key: 'accountName', label: 'Account holder name', type: 'text', placeholder: 'Full name on the account' },
  { key: 'bankName', label: 'Bank name', type: 'text', placeholder: 'Name of your bank' },
  { key: 'accountNumber', label: 'Account number or IBAN', type: 'text', placeholder: 'Account number or IBAN' }
];

function createPayoutOptions(currency, mobileMoneyProviders = [], digitalWalletProviders = []) {
  const providerOption = (label, category) => ({
    id: label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    label,
    category,
    fields: [{
      key: 'walletNumber',
      label: `${label} phone number or wallet ID`,
      type: 'text',
      placeholder: 'Enter the phone number or wallet ID for this service'
    }]
  });

  return {
    currency,
    methods: [
      ...mobileMoneyProviders.map((label) => providerOption(label, 'Mobile money')),
      ...digitalWalletProviders.map((label) => providerOption(label, 'Digital wallet')),
      {
        id: 'bank-transfer',
        label: 'Bank transfer',
        category: 'Bank transfer',
        fields: bankTransferFields
      }
    ]
  };
}

const AFRICAN_PAYOUT_OPTIONS_BY_COUNTRY = {
  Algeria: createPayoutOptions('DZD', ['BaridiMob']),
  Angola: createPayoutOptions('AOA', ['Unitel Money']),
  Benin: createPayoutOptions('XOF', ['MTN MoMo', 'Moov Money', 'Celtiis Cash']),
  Botswana: createPayoutOptions('BWP', ['Orange Money'], ['Smega']),
  'Burkina Faso': createPayoutOptions('XOF', ['Orange Money', 'Moov Money', 'Telecel Money', 'Wave']),
  Burundi: createPayoutOptions('BIF', ['Lumicash', 'EcoCash']),
  'Cabo Verde': createPayoutOptions('CVE', [], ['Vinti4']),
  Cameroon: createPayoutOptions('XAF', ['MTN MoMo', 'Orange Money']),
  'Central African Republic': createPayoutOptions('XAF', ['Orange Money']),
  Chad: createPayoutOptions('XAF', ['Airtel Money', 'Moov Money']),
  Comoros: createPayoutOptions('KMF', ['Huri Money']),
  "Cote d'Ivoire": createPayoutOptions('XOF', ['Orange Money', 'MTN MoMo', 'Moov Money', 'Wave']),
  'Democratic Republic of the Congo': createPayoutOptions('CDF', ['M-Pesa', 'Orange Money', 'Airtel Money', 'Afrimoney']),
  Djibouti: createPayoutOptions('DJF', ['D-Money'], ['WAAFI']),
  Egypt: createPayoutOptions('EGP', ['Vodafone Cash', 'Orange Cash', 'e& Cash', 'WE Pay']),
  'Equatorial Guinea': createPayoutOptions('XAF'),
  Eritrea: createPayoutOptions('ERN'),
  Eswatini: createPayoutOptions('SZL', ['MTN MoMo']),
  Ethiopia: createPayoutOptions('ETB', ['Telebirr', 'CBE Birr', 'M-Pesa', 'HelloCash']),
  Gabon: createPayoutOptions('XAF', ['Airtel Money', 'Moov Money']),
  Gambia: createPayoutOptions('GMD', ['QMoney', 'Afrimoney', 'Wave']),
  Ghana: createPayoutOptions('GHS', ['MTN MoMo', 'Telecel Cash', 'AT Money']),
  Guinea: createPayoutOptions('GNF', ['Orange Money', 'MTN MoMo']),
  'Guinea-Bissau': createPayoutOptions('XOF', ['Orange Money', 'MTN MoMo']),
  Kenya: createPayoutOptions('KES', ['M-Pesa', 'Airtel Money']),
  Lesotho: createPayoutOptions('LSL', ['EcoCash']),
  Liberia: createPayoutOptions('LRD', ['Orange Money', 'Lonestar Cell MTN Money']),
  Libya: createPayoutOptions('LYD'),
  Madagascar: createPayoutOptions('MGA', ['MVola', 'Orange Money', 'Airtel Money']),
  Malawi: createPayoutOptions('MWK', ['Airtel Money', 'TNM Mpamba']),
  Mali: createPayoutOptions('XOF', ['Orange Money', 'Moov Money', 'Wave']),
  Mauritania: createPayoutOptions('MRU', [], ['Bankily', 'Masrvi']),
  Mauritius: createPayoutOptions('MUR', [], ['my.t money', 'Juice by MCB']),
  Morocco: createPayoutOptions('MAD', [], ['Orange Money', 'inwi money']),
  Mozambique: createPayoutOptions('MZN', ['M-Pesa', 'e-Mola', 'mKesh']),
  Namibia: createPayoutOptions('NAD', [], ['PayToday', 'EasyWallet']),
  Niger: createPayoutOptions('XOF', ['Airtel Money', 'Orange Money', 'Moov Money']),
  Nigeria: createPayoutOptions('NGN', [], ['Paga', 'OPay', 'PalmPay']),
  'Republic of the Congo': createPayoutOptions('XAF', ['MTN MoMo', 'Airtel Money']),
  Rwanda: createPayoutOptions('RWF', ['MTN MoMo', 'Airtel Money', 'M-Pesa']),
  'Sao Tome and Principe': createPayoutOptions('STN'),
  Senegal: createPayoutOptions('XOF', ['Orange Money', 'Free Money', 'Wave']),
  Seychelles: createPayoutOptions('SCR'),
  'Sierra Leone': createPayoutOptions('SLE', ['Orange Money', 'Afrimoney']),
  Somalia: createPayoutOptions('SOS', ['ZAAD', 'EVC Plus', 'eDahab', 'Sahal']),
  'South Africa': createPayoutOptions('ZAR', [], ['FNB eWallet', 'Standard Bank Instant Money', 'Capitec Pay']),
  'South Sudan': createPayoutOptions('SSP', ['mGurush', 'MTN MoMo']),
  Sudan: createPayoutOptions('SDG', [], ['Bankak', 'O-Cash']),
  Tanzania: createPayoutOptions('TZS', ['M-Pesa', 'Airtel Money', 'Mixx by Yas', 'HaloPesa']),
  Togo: createPayoutOptions('XOF', ['Flooz', 'Mixx by Yas']),
  Tunisia: createPayoutOptions('TND', [], ['D17', 'Flouci']),
  Uganda: createPayoutOptions('UGX', ['MTN MoMo', 'Airtel Money']),
  Zambia: createPayoutOptions('ZMW', ['Airtel Money', 'MTN MoMo', 'Zamtel Kwacha']),
  Zimbabwe: createPayoutOptions('ZWG', ['EcoCash', 'OneMoney'], ['InnBucks'])
};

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
  AFRICAN_PAYOUT_OPTIONS_BY_COUNTRY,
  calculateCreditBundlePricing,
  countWords,
  shuffleTaskQueueForUser
};

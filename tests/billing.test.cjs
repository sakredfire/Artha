// Runs billing.js against a fake Digital Goods service + PaymentRequest.
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const code = fs.readFileSync('' + require('path').join(__dirname, '..', 'billing.js') + '', 'utf8');

function load(win) { const ctx = vm.createContext({ window: win, Intl, Array, Number, Error }); vm.runInContext(code, ctx); return win.ArthaBilling; }

(async () => {
  // 1. Browser: no billing
  let B = load({});
  assert.strictEqual(await B.isAvailable(), false);
  assert.strictEqual(JSON.stringify(await B.getPrices()), JSON.stringify({ monthly: '₹49', yearly: '₹399' }));
  assert.strictEqual(await B.activePlan(), undefined);
  await assert.rejects(B.buy('monthly'), e => e.code === 'unavailable');

  // 2. Play app with an active yearly sub
  let completed = null;
  const svc = {
    getDetails: async ids => ids.map(id => ({ itemId: id, price: { currency: 'INR', value: id.endsWith('yearly') ? '399.00' : '49.00' } })),
    listPurchases: async () => [{ itemId: 'artha_pro_yearly', purchaseToken: 't' }]
  };
  class PR { constructor(m) { this.m = m; } async show() { return { details: { purchaseToken: 'tok' }, complete: async r => { completed = r; } }; } }
  B = load({ getDigitalGoodsService: async () => svc, PaymentRequest: PR });
  assert.strictEqual(await B.isAvailable(), true);
  const prices = await B.getPrices();
  assert.ok(/399/.test(prices.yearly) && /49/.test(prices.monthly), JSON.stringify(prices));
  assert.strictEqual(await B.activePlan(), 'yearly');
  assert.strictEqual(await B.buy('monthly'), true);
  assert.strictEqual(completed, 'success');
  await assert.rejects(B.buy('weekly'), e => e.code === 'bad_plan');

  // 3. No active sub; user cancels the sheet
  class PRCancel { async show() { const e = new Error('x'); e.name = 'AbortError'; throw e; } }
  B = load({ getDigitalGoodsService: async () => ({ ...svc, listPurchases: async () => [] }), PaymentRequest: PRCancel });
  assert.strictEqual(await B.activePlan(), null);
  await assert.rejects(B.buy('yearly'), e => e.code === 'cancelled');

  // 4. Purchase without a token is failed, not completed
  let comp2 = null;
  class PRNoTok { async show() { return { details: {}, complete: async r => { comp2 = r; } }; } }
  B = load({ getDigitalGoodsService: async () => svc, PaymentRequest: PRNoTok });
  await assert.rejects(B.buy('yearly'), e => e.code === 'no_token');
  assert.strictEqual(comp2, 'fail');

  // 5. Older app build: Chrome still returns a service, but Play never answers. Nothing is sold.
  class PRUnsupported { async show() { const e = new Error('not supported'); e.name = 'NotSupportedError'; throw e; } }
  const dead = { getDetails: async () => { throw new Error('no bridge'); }, listPurchases: async () => { throw new Error('no bridge'); } };
  B = load({ getDigitalGoodsService: async () => dead, PaymentRequest: PRUnsupported });
  assert.strictEqual(await B.isAvailable(), false);
  assert.strictEqual(JSON.stringify(await B.getPrices()), JSON.stringify({ monthly: '₹49', yearly: '₹399' }));
  assert.strictEqual(await B.activePlan(), undefined);
  await assert.rejects(B.buy('monthly'), e => e.code === 'unavailable');
  // ...and a service that answers with no plans (products not found) sells nothing either
  B = load({ getDigitalGoodsService: async () => ({ getDetails: async () => [], listPurchases: async () => [] }), PaymentRequest: PRUnsupported });
  assert.strictEqual(await B.isAvailable(), false);

  // 6. The sheet never opens: the browser's reason is kept for the message
  B = load({ getDigitalGoodsService: async () => svc, PaymentRequest: PRUnsupported });
  await assert.rejects(B.buy('yearly'), e => e.code === 'show_failed' && e.reason === 'NotSupportedError');

  // 7. Acknowledgement: buying sends the token to our server; owned subscriptions are confirmed once.
  const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };
  const calls = [];
  const yes = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: true, json: async () => ({ ok: true }) }; };
  B = load({ getDigitalGoodsService: async () => svc, PaymentRequest: PR });
  assert.strictEqual(await B.buy('monthly', { fetchImpl: yes, storage: mem() }), true);
  assert.deepStrictEqual(calls[0].body, { pkg: 'com.sakredfire.sidestack', sku: 'artha_pro_monthly', token: 'tok' });
  assert.ok(/\/v1\/play\/ack$/.test(calls[0].url));
  const store = mem();
  assert.strictEqual(await B.acknowledgeOwned({ fetchImpl: yes, storage: store }), 1);
  assert.deepStrictEqual(calls[1].body, { pkg: 'com.sakredfire.sidestack', sku: 'artha_pro_yearly', token: 't' });
  assert.strictEqual(await B.acknowledgeOwned({ fetchImpl: yes, storage: store }), 0);
  assert.strictEqual(calls.length, 2);
  const down = async () => { throw new Error('offline'); };
  assert.strictEqual(await B.acknowledgeOwned({ fetchImpl: down, storage: mem() }), 0);
  assert.strictEqual(await B.buy('yearly', { fetchImpl: down, storage: mem() }), true);   // never blocks the buyer
  assert.strictEqual(await load({}).acknowledgeOwned({ fetchImpl: yes }), 0);

  console.log('billing.js: all 7 scenarios pass; prices', prices);
})().catch(e => { console.error('FAIL', e); process.exit(1); });

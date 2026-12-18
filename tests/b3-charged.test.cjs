// Artha B3: after Google Play's sheet has opened, a hiccup on our side must not tell the buyer
// "Nothing was charged" or leave a paid buyer without Pro.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { loadApp } = require('./support/app.cjs');

const billingCode = fs.readFileSync(path.join(__dirname, '..', 'billing.js'), 'utf8');
function loadBilling(win) { vm.runInContext(billingCode, vm.createContext({ window: win, Intl, Array, Number, Error })); return win.ArthaBilling; }

const details = async ids => ids.map(id => ({ itemId: id, price: { currency: 'INR', value: '49.00' } }));
const NOTHING = /nothing was charged/i;

/** The app with a stand-in for billing.js. buyFails: the error code buy() rejects with. owned: what Play lists after. */
function appWith(buyFails, owned) {
  const calls = { ack: 0 };
  const billing = {
    buy: async () => { const e = new Error(buyFails); e.code = buyFails; throw e; },
    activePlan: async () => owned,
    acknowledgeOwned: async () => { calls.ack += 1; return 0; },
    isAvailable: async () => true, getPrices: async () => ({ monthly: '₹49', yearly: '₹399' }), inPlayApp: () => true
  };
  const app = loadApp({ globals: { ArthaBilling: billing } });
  const buttons = [app.makeEl('b1'), app.makeEl('b2')];
  app.queries.set('.pro-plan-btn', buttons);
  return { app, calls, buttons, msg: () => app.el('pro-buy-msg').textContent, toasts: () => app.body.children.map(c => c.textContent).join('|') };
}

(async () => {
  // 1. billing.js: the buyer paid and the token came back, then closing Google's sheet throws. That is still a purchase.
  const svc = { getDetails: details, listPurchases: async () => [] };
  class PRCloseThrows { async show() { return { details: { purchaseToken: 'tok' }, complete: async () => { throw new Error('sheet already gone'); } }; } }
  const B = loadBilling({ getDigitalGoodsService: async () => svc, PaymentRequest: PRCloseThrows });
  const down = async () => { throw new Error('offline'); };
  const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };
  let bought = null;
  try { bought = await B.buy('monthly', { fetchImpl: down, storage: mem() }); } catch (e) { bought = 'threw ' + (e.code || e.message); }
  assert.strictEqual(bought, true, 'buy() after a paid purchase whose sheet would not close: ' + bought);

  // 2. The sheet came back without a token we can read, but Play now lists the subscription: the buyer is Pro.
  let t = appWith('no_token', 'yearly');
  await t.app.ctx.buyProPlan('monthly', null);
  assert.strictEqual(t.app.storage.getItem('ar_tier'), 'pro', 'a paid buyer gets Pro');
  assert.strictEqual(t.app.storage.getItem('ar_tier_src'), 'play');
  assert.strictEqual(t.app.storage.getItem('ar_play_plan'), 'yearly', 'the plan is the one Play lists');
  assert.ok(!NOTHING.test(t.msg()), 'no "Nothing was charged" after a charge: ' + t.msg());
  assert.ok(/Welcome to Sakred Artha Pro/.test(t.toasts()), 'the buyer is told it worked');
  assert.strictEqual(t.calls.ack, 1, 'the purchase found this way is sent for confirmation at once');

  // 3. Same failure, and Play cannot be asked right now: we do not know, so we must not say nothing was charged.
  t = appWith('no_token', undefined);
  await t.app.ctx.buyProPlan('monthly', null);
  assert.ok(t.msg(), 'the buyer is told something');
  assert.ok(!NOTHING.test(t.msg()), 'unknown is not "Nothing was charged": ' + t.msg());
  assert.ok(/reopen/i.test(t.msg()), 'the buyer is told how Pro will arrive if they were charged: ' + t.msg());
  assert.strictEqual(t.app.storage.getItem('ar_tier'), null, 'no Pro without Play saying so');
  assert.ok(t.buttons.every(b => b.disabled === false), 'the buttons work again');

  // 4. A failure after the sheet opened, and Play lists no subscription yet: still not a promise that nothing was charged.
  t = appWith('show_failed', null);
  await t.app.ctx.buyProPlan('yearly', null);
  assert.ok(!NOTHING.test(t.msg()), t.msg());
  assert.strictEqual(t.app.storage.getItem('ar_tier'), null);

  // 5. The buyer closed Google's sheet: nothing was charged, and we still say so.
  t = appWith('cancelled', null);
  await t.app.ctx.buyProPlan('monthly', null);
  assert.ok(NOTHING.test(t.msg()), t.msg());
  assert.strictEqual(t.app.storage.getItem('ar_tier'), null);
  assert.ok(t.buttons.every(b => b.disabled === false));

  // 6. Google's sheet never opened at all (this build cannot sell): nothing was charged.
  t = appWith('unavailable', undefined);
  await t.app.ctx.buyProPlan('monthly', null);
  assert.ok(NOTHING.test(t.msg()), t.msg());

  // 7. The whole path with the real billing.js: paid, the sheet will not close, Play lists the plan. Pro, no scare.
  const svcOwned = { getDetails: details, listPurchases: async () => [{ itemId: 'artha_pro_monthly', purchaseToken: 'tok' }] };
  const app = loadApp({ scripts: ['billing.js'], globals: { getDigitalGoodsService: async () => svcOwned, PaymentRequest: PRCloseThrows, Intl } });
  await app.ctx.buyProPlan('monthly', null);
  assert.strictEqual(app.storage.getItem('ar_tier'), 'pro');
  assert.ok(!NOTHING.test(app.el('pro-buy-msg').textContent), app.el('pro-buy-msg').textContent);

  console.log('b3-charged.test: all 7 scenarios pass');
})().catch(e => { console.error('FAIL', e && e.message ? e.message : e); process.exit(1); });

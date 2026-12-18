// Sakred Artha Pro — Google Play Billing via the Digital Goods API + Payment Request.
// Classic script (index.html is not a module): exposes window.ArthaBilling.
//
// Works only inside the Play-installed TWA (com.sakredfire.sidestack) once its build has the
// androidbrowserhelper billing bridge (twa-manifest features.playBilling.enabled = true).
// Everywhere else every call reports "unavailable" and the app sells nothing in the browser:
// it only points to the Play listing (Play Payments policy: no external payment link in the app).
// Pro is an auto-renewing subscription with two base plans. listPurchases() lists only active
// subscriptions, so the entitlement is re-checked on every launch and lapses with the subscription.
//
// Acknowledgement: complete('success') only closes Google's sheet. It does NOT acknowledge the subscription,
// and Google refunds a subscription that is not acknowledged within 3 days. So the purchase token (nothing
// else) goes to our small server route, which checks it with Google and acknowledges it. A failed call never
// blocks the buyer: Pro is granted and the call repeats on later launches until it succeeds. The phone keeps
// only a short one-way mark of each confirmed token (localStorage 'ar_ack_done'), not the token.
(function () {
  'use strict';

  var PLAY_BILLING_METHOD = 'https://play.google.com/billing';
  var SKUS = { monthly: 'artha_pro_monthly', yearly: 'artha_pro_yearly' };
  var PRICE_FALLBACK = { monthly: '₹49', yearly: '₹399' };
  var PACKAGE = 'com.sakredfire.sidestack';
  var PLAY_LISTING_URL = 'https://play.google.com/store/apps/details?id=' + PACKAGE;
  var MANAGE_URL = 'https://play.google.com/store/account/subscriptions?package=' + PACKAGE;
  var ACK_URL = 'https://shubhdate-api.mihir86-mp.workers.dev/v1/play/ack';
  var ACK_KEY = 'ar_ack_done';

  function PurchaseError(code, message) {
    var e = new Error(message || code);
    e.code = code;
    return e;
  }

  // A TWA launch arrives with an android-app:// referrer on its first page. Remember it for the
  // session so an older app build without the billing bridge can say "update the app".
  try {
    if (typeof document !== 'undefined' && document.referrer.indexOf('android-app://') === 0) {
      sessionStorage.setItem('ar_in_play_app', '1');
    }
  } catch (e) { /* storage blocked */ }
  function inPlayApp() {
    try { return sessionStorage.getItem('ar_in_play_app') === '1'; } catch (e) { return false; }
  }

  var svcPromise = null;
  function service() {
    if (svcPromise) return svcPromise;
    svcPromise = (async function () {
      if (typeof window.getDigitalGoodsService !== 'function') return null;
      try {
        return (await window.getDigitalGoodsService(PLAY_BILLING_METHOD)) || null;
      } catch (e) {
        return null;
      }
    })();
    return svcPromise;
  }

  // Chrome hands a service object to ANY Play-installed TWA, also to an older app build that has
  // no billing bridge. Only an answer from Play (the plans come back) proves this build can sell;
  // without it the buy buttons would open nothing and fail. A "yes" is remembered for the session,
  // a "no" is asked again next time (the phone may have been offline).
  var canSell = false;
  async function isAvailable() {
    if (canSell) return true;
    if (typeof window.PaymentRequest !== 'function') return false;
    var svc = await service();
    if (!svc) return false;
    try {
      var details = await svc.getDetails([SKUS.monthly, SKUS.yearly]);
      canSell = Array.isArray(details) && details.some(function (d) {
        return d && (d.itemId === SKUS.monthly || d.itemId === SKUS.yearly);
      });
    } catch (e) {
      canSell = false;
    }
    return canSell;
  }

  function formatPrice(price) {
    try {
      return new Intl.NumberFormat('en-IN', { style: 'currency', currency: price.currency, maximumFractionDigits: 2 })
        .format(Number(price.value))
        .replace(/\.00$/, '');
    } catch (e) {
      return price.currency + ' ' + price.value;
    }
  }

  /** Localised Play prices for both plans, or the fallbacks. */
  async function getPrices() {
    var out = { monthly: PRICE_FALLBACK.monthly, yearly: PRICE_FALLBACK.yearly };
    var svc = await service();
    if (!svc) return out;
    try {
      var details = await svc.getDetails([SKUS.monthly, SKUS.yearly]);
      ['monthly', 'yearly'].forEach(function (plan) {
        var d = Array.isArray(details) ? details.find(function (x) { return x.itemId === SKUS[plan]; }) : null;
        if (d && d.price) out[plan] = formatPrice(d.price);
      });
    } catch (e) { /* keep fallbacks */ }
    return out;
  }

  /** 'monthly' | 'yearly' when this Google account has an active Pro subscription, else null.
   *  undefined when billing is unavailable (so callers can tell "no" from "can't tell"). */
  async function activePlan() {
    var svc = await service();
    if (!svc) return undefined;
    try {
      var list = await svc.listPurchases();
      if (!Array.isArray(list)) return null;
      if (list.some(function (p) { return p.itemId === SKUS.yearly; })) return 'yearly';
      if (list.some(function (p) { return p.itemId === SKUS.monthly; })) return 'monthly';
      return null;
    } catch (e) {
      return undefined;
    }
  }

  /** Proof of the active Pro subscription for the shared Pro check: { sku, token }, or null (not in the
   *  Play app, no active plan, or Play did not answer). Read from Play each time; never stored. */
  async function ownedProProof() {
    var svc = await service();
    if (!svc) return null;
    try {
      var list = await svc.listPurchases();
      if (!Array.isArray(list)) return null;
      var pick = function (sku) {
        return list.find(function (p) { return p && p.itemId === sku && p.purchaseToken; });
      };
      var p = pick(SKUS.yearly) || pick(SKUS.monthly);
      return p ? { sku: p.itemId, token: String(p.purchaseToken) } : null;
    } catch (e) {
      return null;
    }
  }

  function tokenMark(token) {
    var h = 5381;
    var t = String(token);
    for (var i = 0; i < t.length; i += 1) h = ((h << 5) + h + t.charCodeAt(i)) >>> 0;
    return h.toString(36) + '.' + t.length;
  }
  function ackMarks(store) {
    try {
      var v = JSON.parse(store.getItem(ACK_KEY) || '[]');
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }
  function rememberAck(tokens, store) {
    store = store || (function () { try { return localStorage; } catch (e) { return null; } })();
    if (!store || !tokens.length) return;
    try {
      var all = ackMarks(store).concat(tokens.map(tokenMark));
      all = all.filter(function (m, i) { return all.indexOf(m) === i; }).slice(-20);
      store.setItem(ACK_KEY, JSON.stringify(all));
    } catch (e) { /* storage full or blocked: the call repeats next launch */ }
  }

  /** Ask our server to acknowledge one subscription with Google. True on a confirmed yes. Never throws. */
  async function acknowledgeWithServer(sku, token, opts) {
    opts = opts || {};
    var f = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!f || !token) return false;
    var timer = null;
    try {
      var ctl = typeof AbortController === 'function' ? new AbortController() : null;
      var call = f(ACK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pkg: PACKAGE, sku: sku, token: String(token) }),
        signal: ctl ? ctl.signal : undefined
      });
      var timeout = typeof setTimeout !== 'function' ? null : new Promise(function (resolve) {
        timer = setTimeout(function () { if (ctl) ctl.abort(); resolve(null); }, opts.timeoutMs || 8000);
      });
      var res = await (timeout ? Promise.race([call, timeout]) : call);
      if (!res || !res.ok) return false;
      var body = await res.json().catch(function () { return null; });
      return Boolean(body && body.ok === true);
    } catch (e) {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Acknowledge every Pro subscription this account owns that this phone has not confirmed yet.
   *  Runs by itself on every launch; returns how many were confirmed now. Never throws. */
  async function acknowledgeOwned(opts) {
    opts = opts || {};
    var svc = await service();
    if (!svc) return 0;
    var list;
    try { list = await svc.listPurchases(); } catch (e) { return 0; }
    if (!Array.isArray(list)) return 0;
    var store = opts.storage || (function () { try { return localStorage; } catch (e) { return null; } })();
    var done = store ? ackMarks(store) : [];
    var fresh = [];
    for (var i = 0; i < list.length; i += 1) {
      var p = list[i];
      if (!p || (p.itemId !== SKUS.monthly && p.itemId !== SKUS.yearly) || !p.purchaseToken) continue;
      var mark = tokenMark(p.purchaseToken);
      if (done.indexOf(mark) !== -1 || fresh.some(function (t) { return tokenMark(t) === mark; })) continue;
      if (await acknowledgeWithServer(p.itemId, p.purchaseToken, opts)) fresh.push(p.purchaseToken);
    }
    rememberAck(fresh, store);
    return fresh.length;
  }

  /** Subscribe inside the Play app. Resolves true on success; throws {code} otherwise. */
  async function buy(plan, opts) {
    opts = opts || {};
    var sku = SKUS[plan];
    if (!sku) throw PurchaseError('bad_plan');
    if (!(await isAvailable())) throw PurchaseError('unavailable');
    var response;
    try {
      var request = new window.PaymentRequest(
        [{ supportedMethods: PLAY_BILLING_METHOD, data: { sku: sku } }],
        // Play ignores this total and charges the Play Console price.
        { total: { label: sku, amount: { currency: 'INR', value: '0' } } }
      );
      response = await request.show();
    } catch (e) {
      // AbortError = the buyer closed Google Play's sheet, or Play closed it itself (it shows its
      // own reason there). Anything else means the sheet never opened; keep the browser's reason.
      var err = PurchaseError(e && e.name === 'AbortError' ? 'cancelled' : 'show_failed', e && e.message);
      err.reason = (e && e.name) || 'Error';
      throw err;
    }
    var details = (response && response.details) || {};
    var token = details.purchaseToken || details.token;
    if (!token) {
      try { await response.complete('fail'); } catch (e) { /* ignore */ }
      throw PurchaseError('no_token');
    }
    // Confirm with Google through our server (see the top of this file), then close the sheet. The buyer has
    // paid, so Pro is granted either way; an unconfirmed token is retried by acknowledgeOwned() next launch.
    if (await acknowledgeWithServer(sku, token, opts)) rememberAck([token], opts.storage);
    // The buyer has paid by now. If closing Google's sheet throws, that is still a purchase, not a failure.
    try { await response.complete('success'); } catch (e) { /* the sheet is already gone */ }
    return true;
  }

  window.ArthaBilling = {
    SKUS: SKUS,
    PRICE_FALLBACK: PRICE_FALLBACK,
    PLAY_LISTING_URL: PLAY_LISTING_URL,
    MANAGE_URL: MANAGE_URL,
    isAvailable: isAvailable,
    inPlayApp: inPlayApp,
    getPrices: getPrices,
    activePlan: activePlan,
    ownedProProof: ownedProProof,
    buy: buy,
    acknowledgeOwned: acknowledgeOwned,
    tokenMark: tokenMark,
    formatPrice: formatPrice
  };

  // On every launch inside the Play app: confirm anything Google has not been told about yet.
  // Off the Play app there is no billing service and this does nothing.
  if (typeof window.getDigitalGoodsService === 'function' && typeof setTimeout === 'function') {
    setTimeout(function () { acknowledgeOwned().catch(function () { return 0; }); }, 1500);
  }
})();

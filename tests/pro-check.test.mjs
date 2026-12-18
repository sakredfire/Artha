// D11-7: Sakred Artha and the shared Pro check. Run with: node --test tests/pro-check.test.mjs
// Keys are made in memory, the "server" is a function, and the page tests run the real functions cut out of
// index.html inside a small stand-in page. Made-up data only; nothing here calls a real service.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { webcrypto, createHash } from 'node:crypto';
import { proofMark, GRACE_DAYS, GRACE_LINE } from '../pro-check.js';
import { PRO_CHECK_PUBLIC_KEY, PRO_CHECK_URL, PRO_CHECK_APP, PRO_CHECK_STORAGE_KEY } from '../pro-check-config.js';
import { createArthaGate } from '../pro-gate.js';

const DAY = 86400;
const NOW = 1797552000;
const URL_ = 'https://pro-check.example.invalid/v1/pro/check';
const TOKEN = 'made-up-purchase-token-0000000000000000';
const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const PAGE = read('../index.html');
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

function memoryStorage(seed = {}) {
  const m = new Map(Object.entries(seed));
  const s = {
    writes: 0,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { s.writes += 1; m.set(k, String(v)); },
    removeItem: (k) => { if (m.has(k)) s.writes += 1; m.delete(k); },
    dump: () => Object.fromEntries(m)
  };
  return s;
}
async function makeServer() {
  const pair = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const publicKey = Buffer.from(await webcrypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
  const server = { publicKey, answer: null, calls: 0, seen: [], at: NOW };
  server.fetch = async (url, init) => {
    server.calls += 1;
    const req = JSON.parse(init.body);
    server.seen.push(req);
    const a = typeof server.answer === 'function' ? await server.answer(req) : server.answer;
    if (a === 'down') throw new Error('offline');
    if (typeof a === 'number') return new Response('{}', { status: a });
    if (a === 'unsigned') return Response.json({ pro: false, reason: 'made_up' });
    if (a === 'none') return Response.json({ pro: null, reason: 'unknown' });
    const proof = a.otherProof || req.proof;
    const payload = { v: 1, app: req.app, kind: req.kind, mark: await proofMark(req.app, req.kind, proof), pro: a.pro, paidUntil: null, trustUntil: a.pro ? a.trustUntil : null, reason: a.reason || (a.pro ? 'active' : 'refunded'), at: server.at };
    const signed = JSON.stringify(payload);
    const sig = Buffer.from(await webcrypto.subtle.sign({ name: 'Ed25519' }, pair.privateKey, new TextEncoder().encode(signed))).toString('base64url');
    return Response.json({ pro: payload.pro, reason: payload.reason, signed, sig });
  };
  return server;
}
/** A stand-in for window.ArthaBilling that owns a subscription (or not) and counts the questions put to it. */
function billingStub(owned = true) {
  const b = { asks: 0, ownedProProof: async () => { b.asks += 1; return owned ? { sku: 'artha_pro_yearly', token: TOKEN } : null; } };
  return b;
}
const PLAY_PRO = { ar_tier: 'pro', ar_tier_src: 'play', ar_play_plan: 'yearly', ar_tier_token: 'ar_pro_play_yearly' };
const LIST_CODE_PRO = { ar_tier: 'pro', ar_tier_src: 'code', ar_activated_code: 'ARTHA-MADE-UP01', ar_tier_token: 'ar_pro_ARTHA-MADE-UP01' };
const OLD_PRO = { ar_tier: 'pro' };

/** A switched-on gate over one storage, with a clock the test moves. */
function onGate(server, storage, billing, now) {
  return createArthaGate({ storage, billing: () => billing, deps: { publicKey: server.publicKey, url: URL_, fetchImpl: server.fetch, now: () => now.t } });
}

// ---------- the real functions of index.html, run in a stand-in page ----------
/** The source of one top-level `function name(...) {...}` of the page (strings, templates and comments skipped). */
function cut(name) {
  const m = new RegExp(`(?:async )?function ${name}\\(`).exec(PAGE);
  assert.ok(m, `index.html has function ${name}`);
  let i = PAGE.indexOf('{', PAGE.indexOf(')', m.index));
  let depth = 0;
  const stack = []; // 'tpl' while inside a template literal's ${ }
  for (; i < PAGE.length; i += 1) {
    const c = PAGE[i];
    const two = PAGE.slice(i, i + 2);
    if (two === '//') { i = PAGE.indexOf('\n', i); continue; }
    if (two === '/*') { i = PAGE.indexOf('*/', i) + 1; continue; }
    if (c === "'" || c === '"') {
      for (i += 1; PAGE[i] !== c; i += 1) if (PAGE[i] === '\\') i += 1;
      continue;
    }
    if (c === '`') {
      for (i += 1; PAGE[i] !== '`'; i += 1) {
        if (PAGE[i] === '\\') i += 1;
        else if (PAGE[i] === '$' && PAGE[i + 1] === '{') { stack.push(depth); depth += 1; i += 1; break; }
      }
      continue;
    }
    if (c === '{') depth += 1;
    if (c === '}') {
      depth -= 1;
      if (stack.length && stack[stack.length - 1] === depth) { // back inside the template literal
        stack.pop();
        for (i += 1; PAGE[i] !== '`'; i += 1) {
          if (PAGE[i] === '\\') i += 1;
          else if (PAGE[i] === '$' && PAGE[i + 1] === '{') { stack.push(depth); depth += 1; i += 1; break; }
        }
        continue;
      }
      if (depth === 0) return PAGE.slice(m.index, i + 1);
    }
  }
  throw new Error(`could not cut ${name}`);
}
const PAGE_FUNCTIONS = ['getTrialState', 'isInTrial', 'getTier', 'proHeldAs', 'isPro', 'setProFromPlay', 'afterTierChange', 'syncPlayEntitlement',
  'runProCheck', 'proCheckAfterPurchase', 'proNoteBox', 'proHoldNote', 'proGraceNote', 'sha256Hex', 'activateCode'];
/** The page's Pro functions over `storage`, with `gate` as window.ArthaProCheck (or none) and a made-up code on the built-in list. */
async function page({ storage, gate = null, billing = null, listCode = 'ARTHA-MADE-UP01', nowMs = NOW * 1000 } = {}) {
  const els = { 'unlock-code-input': { value: '' }, 'code-error': { style: {}, textContent: '' } };
  const p = { fetched: 0, toasts: [], redraws: 0, els };
  const ctx = vm.createContext({
    localStorage: storage,
    window: { ArthaProCheck: gate || undefined, ArthaBilling: billing || undefined },
    document: { getElementById: (id) => els[id] || null },
    crypto: webcrypto,
    TextEncoder,
    Uint8Array,
    Array,
    Promise,
    JSON,
    Math,
    Date: class extends Date { static now() { return nowMs; } },
    fetch: async () => { p.fetched += 1; throw new Error('the page must not fetch here'); },
    proToast: (t) => p.toasts.push(t),
    loadProfileIntoApp: () => { p.redraws += 1; },
    updateAIUsageBadge: () => {},
    refreshProUI: () => {},
    COMP_CODE_HASHES: [sha256('artha-comp-v1:' + listCode)]
  });
  vm.runInContext(PAGE_FUNCTIONS.map(cut).join('\n'), ctx);
  p.ctx = ctx;
  p.tier = () => vm.runInContext('getTier()', ctx);
  p.type = async (code) => { els['unlock-code-input'].value = code; els['code-error'].textContent = ''; await vm.runInContext('activateCode()', ctx); return els['code-error'].textContent; };
  p.run = (src) => vm.runInContext(src, ctx);
  return p;
}

// ---------- the golden rule ----------
test('D11-7 golden rule: with PRO_CHECK_PUBLIC_KEY empty Artha asks no server, asks Play for nothing new, stores nothing, and Pro and the unlock codes are exactly as today', async () => {
  assert.equal(PRO_CHECK_PUBLIC_KEY, '', 'the public key ships empty');
  assert.equal(PRO_CHECK_URL, '', 'the address ships empty');
  const realFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = async () => { fetched += 1; throw new Error('no call may be made'); };
  try {
    for (const [name, seed, tier] of [
      ['Pro from Google Play', PLAY_PRO, 'pro'],
      ['Pro from a built-in code', LIST_CODE_PRO, 'pro'],
      ['Pro from before Nov 2026', OLD_PRO, 'pro'],
      ['free', { ar_tier: 'free' }, 'free'],
      ['never opened Pro', {}, 'free']
    ]) {
      const storage = memoryStorage(seed);
      const billing = billingStub(true);
      const gate = createArthaGate({ storage, billing: () => billing }); // the real, shipped switches
      assert.equal(gate.switchedOn(), false, name);
      for (const midScreen of [false, true]) {
        assert.deepEqual(await gate.onFront({ midScreen }), { verdict: 'as-is', changed: false, asked: false }, name);
      }
      assert.equal(await gate.redeem('ANY-CODE-AT-ALL'), 'none', name);
      assert.equal(gate.graceLine(), '', name);
      assert.equal(billing.asks, 0, `${name}: Play is not asked for a proof`);
      assert.deepEqual(storage.dump(), seed, `${name}: storage is untouched`);
      assert.equal(storage.writes, 0, `${name}: nothing is written`);
      const p = await page({ storage, gate, billing });
      assert.equal(p.tier(), tier, `${name}: the tier is as today`);
      assert.equal(await p.run('runProCheck(false)'), false, name);
      assert.equal(p.tier(), tier, name);
    }
    assert.equal(fetched, 0, 'no call to any server');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('D11-7 golden rule (page): with the key empty a built-in code unlocks exactly as today, a wrong code is refused, and neither is sent anywhere', async () => {
  for (const withGate of [false, true]) {
    const storage = memoryStorage({ ar_tier: 'free', ar_trial: JSON.stringify({ started: 1 }) });
    const gate = withGate ? createArthaGate({ storage, billing: () => null }) : null;
    const p = await page({ storage, gate });
    assert.equal(await p.type('not-a-code'), 'That code did not work. Please check it and try again.');
    assert.deepEqual(storage.dump(), { ar_tier: 'free', ar_trial: JSON.stringify({ started: 1 }) });
    assert.equal(await p.type(' artha-made-up01 '), '');
    assert.deepEqual(storage.dump(), { ar_tier: 'pro', ar_tier_src: 'code', ar_tier_token: 'ar_pro_ARTHA-MADE-UP01', ar_activated_code: 'ARTHA-MADE-UP01' });
    assert.equal(p.tier(), 'pro');
    assert.equal(p.toasts.length, 1);
    assert.equal(p.fetched, 0);
    assert.equal(storage.getItem(PRO_CHECK_STORAGE_KEY), null);
  }
});

// ---------- with the key set: Google Play ----------
test('D11-7 key set, Play: a signed yes is kept; a signed no holds Pro back only from the next start; a later yes gives it back', async () => {
  const server = await makeServer();
  const storage = memoryStorage(PLAY_PRO);
  const now = { t: NOW };
  const gate = onGate(server, storage, billingStub(true), now);
  const p = await page({ storage, gate });
  assert.equal(gate.switchedOn(), true);

  server.answer = { pro: true, trustUntil: NOW + 10 * DAY };
  assert.deepEqual(await gate.onFront(), { verdict: 'on', changed: false, asked: true });
  assert.deepEqual(server.seen[0], { app: 'artha', kind: 'play', proof: { sku: 'artha_pro_yearly', token: TOKEN } });
  assert.ok(storage.getItem(PRO_CHECK_STORAGE_KEY), 'the signed answer is kept');
  assert.equal(p.tier(), 'pro');
  await gate.onFront();
  assert.equal(server.calls, 1, 'asked at most once a day');

  // A refund: the signed no arrives while the app is open. Nothing changes on this screen.
  now.t += DAY + 60;
  server.answer = { pro: false, reason: 'refunded' };
  assert.equal((await gate.onFront()).changed, false);
  assert.equal(p.tier(), 'pro', 'still Pro while this screen is in use');
  // The next start: Pro is held back. The purchase record itself is not touched.
  now.t += 600;
  assert.equal(await p.run('runProCheck(false)'), true);
  assert.equal(storage.getItem('ar_pro_hold'), 'off');
  assert.equal(storage.getItem('ar_tier'), 'pro');
  assert.equal(p.tier(), 'free');
  assert.equal(p.redraws, 1, 'the page redraws once');
  assert.match(p.run('proHoldNote()'), /no longer active\. All your records are still here\./);

  // The owner switches the row back on: Pro returns at the next successful check.
  now.t += DAY + 60;
  server.answer = { pro: true, trustUntil: now.t + 10 * DAY };
  assert.equal((await gate.onFront()).verdict, 'on');
  assert.equal(storage.getItem('ar_pro_hold'), null);
  assert.equal(p.tier(), 'pro');
});

test('D11-7 never a no: no answer, an error, an unsigned no, another key or an answer for another purchase changes nothing', async () => {
  const other = await makeServer();
  for (const answer of ['down', 500, 'unsigned', 'none', { pro: false, otherProof: { sku: 'artha_pro_yearly', token: 'another-made-up-token-000000000000' } }, 'other-key']) {
    const server = await makeServer();
    const storage = memoryStorage(PLAY_PRO);
    const now = { t: NOW };
    // 'other-key': a correctly formed "no", but signed by a key that is not the one this app trusts.
    other.answer = { pro: false };
    const gate = onGate(answer === 'other-key' ? { publicKey: server.publicKey, fetch: other.fetch } : server, storage, billingStub(true), now);
    server.answer = answer;
    for (let start = 0; start < 3; start += 1) {
      const r = await gate.onFront();
      assert.equal(r.verdict, 'as-is', JSON.stringify(answer));
      assert.equal(r.changed, false);
      now.t += DAY + 60;
    }
    assert.equal(storage.getItem('ar_pro_hold'), null, JSON.stringify(answer));
    assert.equal(storage.getItem('ar_tier'), 'pro');
  }
});

test('D11-7 key set: after the trust time Pro stays on 14 more days with the quiet line, then pauses, and returns at the first good check', async () => {
  const server = await makeServer();
  const storage = memoryStorage(PLAY_PRO);
  const now = { t: NOW };
  const gate = onGate(server, storage, billingStub(true), now);
  const p = await page({ storage, gate });
  server.answer = { pro: true, trustUntil: NOW + 3 * DAY };
  await gate.onFront();
  server.answer = 'down';
  now.t = NOW + 3 * DAY + 3600;
  assert.equal((await gate.onFront()).verdict, 'grace');
  assert.equal(gate.graceLine(), GRACE_LINE);
  assert.match(p.run('proGraceNote()'), /Connect once to confirm Pro/);
  assert.equal(p.tier(), 'pro');
  now.t = NOW + (3 + GRACE_DAYS) * DAY - 3600;
  assert.equal((await gate.onFront()).verdict, 'grace');
  assert.equal(p.tier(), 'pro', 'still Pro on the last day of the 14');
  now.t = NOW + (3 + GRACE_DAYS) * DAY + 3600;
  const r = await gate.onFront();
  assert.deepEqual([r.verdict, r.changed], ['paused', true]);
  assert.equal(p.tier(), 'free');
  assert.match(p.run('proHoldNote()'), /paused until this device can confirm it/);
  assert.equal(storage.getItem('ar_tier'), 'pro', 'the purchase record is kept');
  server.answer = { pro: true, trustUntil: now.t + 30 * DAY };
  now.t += 600;
  assert.deepEqual([(await gate.onFront()).verdict, storage.getItem('ar_pro_hold'), p.tier()], ['on', null, 'pro']);
});

test('D11-7 never lock out: a built-in code, an older activation and a free trial are never asked about or held back, and a phone that cannot show its purchase right now is left alone', async () => {
  const server = await makeServer();
  server.answer = { pro: false, reason: 'refunded' };
  for (const seed of [LIST_CODE_PRO, OLD_PRO, { ...LIST_CODE_PRO, ar_pro_id: 'made_up_install_id_0001', ar_pro_code: 'ANOTHER-CODE' }]) {
    const storage = memoryStorage(seed);
    const now = { t: NOW };
    const billing = billingStub(true);
    const gate = onGate(server, storage, billing, now);
    for (let start = 0; start < 3; start += 1, now.t += DAY + 60) assert.deepEqual(await gate.onFront(), { verdict: 'as-is', changed: false, asked: false });
    assert.equal(billing.asks, 0);
    assert.deepEqual(storage.dump(), seed);
  }
  assert.equal(server.calls, 0, 'the server never hears of them');

  // Play did not answer (or an older app build): nothing is asked and Pro stays.
  const storage = memoryStorage(PLAY_PRO);
  const now = { t: NOW };
  const gate = onGate(server, storage, billingStub(false), now);
  for (let start = 0; start < 3; start += 1, now.t += DAY + 60) assert.equal((await gate.onFront()).verdict, 'as-is');
  assert.equal(server.calls, 0);
  assert.equal(storage.getItem('ar_pro_hold'), null);

  // A free trial counts as Pro whatever the check says.
  const held = memoryStorage({ ...PLAY_PRO, ar_pro_hold: 'off', ar_trial: JSON.stringify({ started: NOW * 1000 - DAY * 1000 }) });
  assert.equal((await page({ storage: held })).tier(), 'pro');
  held.removeItem('ar_trial');
  assert.equal((await page({ storage: held })).tier(), 'free');
});

test('D11-7 a fresh purchase or restore lets go of a hold at once, and the check that follows never starts one on that screen', async () => {
  const server = await makeServer();
  const storage = memoryStorage({ ...PLAY_PRO, ar_pro_hold: 'off' });
  const now = { t: NOW };
  const gate = onGate(server, storage, billingStub(true), now);
  const p = await page({ storage, gate });
  server.answer = { pro: false, reason: 'refunded' };
  assert.equal(p.tier(), 'free');
  p.run('proCheckAfterPurchase()');
  assert.equal(storage.getItem('ar_pro_hold'), null);
  assert.equal(p.tier(), 'pro');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(server.calls, 1, 'the server is asked at once');
  assert.equal(p.tier(), 'pro', 'a signed no does not take Pro away on this screen');
});

// ---------- with the key set: codes ----------
test('D11-7 key set, codes: a built-in code is checked on the device and never sent; another code unlocks on a signed yes, is refused on a signed no, and no answer changes nothing', async () => {
  const server = await makeServer();
  const now = { t: NOW };
  // Built-in code: unlocks, and the server never hears of it.
  let storage = memoryStorage({ ar_tier: 'free' });
  let p = await page({ storage, gate: onGate(server, storage, null, now) });
  server.answer = { pro: false, reason: 'code_off' };
  assert.equal(await p.type('ARTHA-MADE-UP01'), '');
  assert.equal(p.tier(), 'pro');
  assert.equal(server.calls, 0);
  assert.equal(storage.getItem('ar_pro_code'), null);

  // No answer (offline, or a code the server does not know): nothing changes.
  for (const answer of ['down', 'none', 500, 'unsigned']) {
    storage = memoryStorage({ ar_tier: 'free' });
    p = await page({ storage, gate: onGate(server, storage, null, now) });
    server.answer = answer;
    assert.equal(await p.type('NEW-GIFT-0001'), 'That code did not work. Please check it and try again.');
    assert.deepEqual(storage.dump(), { ar_tier: 'free' });
  }
  // Signed no.
  server.answer = { pro: false, reason: 'code_ended' };
  assert.equal(await p.type('NEW-GIFT-0001'), 'That code is no longer active.');
  assert.deepEqual(storage.dump(), { ar_tier: 'free' });
  // Signed yes: Pro, and the code with a random install id is kept for later checks.
  server.answer = { pro: true, trustUntil: NOW + 7 * DAY, reason: 'code' };
  assert.equal(await p.type('new-gift-0001'), '');
  const id = storage.getItem('ar_pro_id');
  assert.match(id, /^[A-Za-z0-9_-]{16,64}$/);
  assert.deepEqual(storage.dump(), {
    ar_tier: 'pro', ar_tier_src: 'code', ar_tier_token: 'ar_pro_NEW-GIFT-0001', ar_activated_code: 'NEW-GIFT-0001',
    ar_pro_code: 'NEW-GIFT-0001', ar_pro_id: id, [PRO_CHECK_STORAGE_KEY]: storage.getItem(PRO_CHECK_STORAGE_KEY)
  });
  assert.deepEqual(server.seen.at(-1), { app: 'artha', kind: 'code', proof: { code: 'NEW-GIFT-0001', id } });
  assert.equal(p.tier(), 'pro');
});

test('D11-7 key set, codes: an accepted code is checked again with the same code and id; when it ends Pro is held back from the next start; a built-in code then unlocks again', async () => {
  const server = await makeServer();
  const now = { t: NOW };
  const storage = memoryStorage({ ar_tier: 'free' });
  const gate = onGate(server, storage, null, now);
  const p = await page({ storage, gate });
  server.answer = { pro: true, trustUntil: NOW + 7 * DAY, reason: 'code' };
  await p.type('NEW-GIFT-0001');
  const id = storage.getItem('ar_pro_id');

  now.t += DAY + 60;
  server.answer = { pro: false, reason: 'code_ended' };
  assert.equal((await gate.onFront()).changed, false);
  assert.deepEqual(server.seen.at(-1).proof, { code: 'NEW-GIFT-0001', id });
  assert.equal(p.tier(), 'pro');
  now.t += 600;
  assert.deepEqual([(await gate.onFront()).verdict, p.tier(), storage.getItem('ar_tier')], ['off', 'free', 'pro']);

  // A built-in code typed now unlocks, lets go of the hold and is never checked afterwards.
  const calls = server.calls;
  assert.equal(await p.type('ARTHA-MADE-UP01'), '');
  assert.equal(storage.getItem('ar_pro_hold'), null);
  assert.equal(p.tier(), 'pro');
  now.t += 2 * DAY;
  assert.deepEqual(await gate.onFront(), { verdict: 'as-is', changed: false, asked: false });
  assert.equal(server.calls, calls);
});

// ---------- billing, backup, the app shell ----------
test('D11-7 billing: ownedProProof gives the sku and token of the active subscription, or null', async () => {
  const code = read('../billing.js');
  const load = (win) => { vm.runInContext(code, vm.createContext({ window: win, Intl, Array, Number, Error })); return win.ArthaBilling; };
  assert.equal(await load({}).ownedProProof(), null, 'a plain browser');
  const svc = (list) => ({ getDigitalGoodsService: async () => ({ listPurchases: async () => list }) });
  const proof = async (list) => JSON.stringify(await load(svc(list)).ownedProProof()); // made in another realm, so compared as text
  assert.equal(await proof([{ itemId: 'artha_pro_monthly', purchaseToken: 'm' }, { itemId: 'artha_pro_yearly', purchaseToken: 'y' }]), '{"sku":"artha_pro_yearly","token":"y"}');
  assert.equal(await proof([{ itemId: 'artha_pro_monthly', purchaseToken: 'm' }]), '{"sku":"artha_pro_monthly","token":"m"}');
  assert.equal(await load(svc([{ itemId: 'something_else', purchaseToken: 'x' }, { itemId: 'artha_pro_yearly' }])).ownedProProof(), null);
  assert.equal(await load({ getDigitalGoodsService: async () => ({ listPurchases: async () => { throw new Error('play is busy'); } }) }).ownedProProof(), null);
});

test('D11-7 a backup never carries Pro, a hold, a code, the install id or the stored answer, and a restore leaves the device\'s own alone', () => {
  const B = createRequire(import.meta.url)('../backup.js');
  const own = { ...PLAY_PRO, ar_pro_hold: 'paused', ar_pro_code: 'NEW-GIFT-0001', ar_pro_id: 'made_up_install_id_0001', ar_activated_code: 'NEW-GIFT-0001', [PRO_CHECK_STORAGE_KEY]: '{"signed":"x"}' };
  const storage = memoryStorage({ ...own, incomeEntries: '[{"id":1}]' });
  const file = JSON.stringify(B.collect(storage));
  for (const k of Object.keys(own)) assert.ok(!file.includes(k), k);
  // A hand-edited file cannot bring them in either.
  const edited = JSON.parse(file);
  edited.data = { ...edited.data, ar_tier: 'pro', ar_pro_hold: 'off', ar_pro_id: 'x' };
  const free = memoryStorage({});
  const parsed = B.parse(JSON.stringify(edited));
  if (parsed.ok) B.apply(free, parsed.entries);
  for (const k of ['ar_tier', 'ar_pro_hold', 'ar_pro_id']) assert.equal(free.getItem(k), null, k);
  const parsedOwn = B.parse(file);
  assert.equal(parsedOwn.ok, true);
  B.apply(storage, parsedOwn.entries);
  for (const [k, v] of Object.entries(own)) assert.equal(storage.getItem(k), v, k);
});

test('D11-7 the app shell: the shared module is the studio\'s one file, the page loads the glue without waiting for it, and "delete my data" clears what the check stored', () => {
  // SHA-256 of projects/followup-buddy/app/lib/pro-check.js in sakred-os: every app carries the same file.
  assert.equal(sha256(read('../pro-check.js')), 'e09fccce8665717d5d3ace668002266a195053fe0439140b70aca0415b47c973');
  assert.equal(PRO_CHECK_APP, 'artha');
  assert.match(PAGE, /<script type="module" async src="\.\/pro-gate\.js\?v=(\d+)"><\/script>/);
  const v = /pro-gate\.js\?v=(\d+)/.exec(PAGE)[1];
  assert.ok(read('../sw.js').includes(`const CACHE_NAME = 'artha-v${v}';`), 'the offline cache name moves with the scripts');
  assert.equal((PAGE.match(new RegExp(`\\.js\\?v=${v}"`, 'g')) || []).length, 5, 'all five scripts carry the same number');
  const wipe = /\[([^\]]*'ar_tier'[^\]]*)\]\.forEach\(k => localStorage\.removeItem\(k\)\)/.exec(PAGE)[1];
  for (const k of ['ar_pro_hold', 'ar_pro_code', 'ar_pro_id', PRO_CHECK_STORAGE_KEY]) assert.ok(wipe.includes(`'${k}'`), k);
  // The page reaches the check only through window.ArthaProCheck, and only when it is there.
  assert.match(cut('runProCheck'), /if \(!G\) return Promise\.resolve\(false\);/);
  assert.match(cut('activateCode'), /COMP_CODE_HASHES\.includes\(await sha256Hex\('artha-comp-v1:' \+ code\)\)/);
  if (PRO_CHECK_URL && fs.existsSync(new URL('../_headers', import.meta.url))) {
    assert.ok(read('../_headers').includes(new URL(PRO_CHECK_URL).origin), 'connect-src allows the check');
  }
});

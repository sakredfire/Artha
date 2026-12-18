// Artha B9: a paying user gets the 10 AI questions a day that Pro promises.
// A question counts only once it has been answered, and "a day" is the user's own day, not London's.
process.env.TZ = 'Asia/Kolkata';
const assert = require('assert');
const { loadApp } = require('./support/app.cjs');

assert.strictEqual(new Date('2026-12-18T12:00:00Z').getTimezoneOffset(), -330, 'this test runs on India time');

// A clock the test can move. The app's script sees this in place of Date.
const clock = { now: Date.parse('2026-12-18T10:00:00Z') };
class FakeDate extends Date {
  constructor(...a) { if (a.length) super(...a); else super(clock.now); }
  static now() { return clock.now; }
}

const answer = text => async () => ({ json: async () => ({ content: [{ text }] }) });
const offline = async () => { throw new Error('offline'); };

function pro(fetchImpl) {
  let calls = 0;
  const app = loadApp({
    storage: { ar_tier: 'pro', ar_tier_src: 'play', ar_play_plan: 'yearly' },
    globals: { Date: FakeDate },
    fetch: (...a) => { calls += 1; return app.fetchImpl(...a); }
  });
  app.fetchImpl = fetchImpl;
  app.ask = async q => { app.el('ai-inp').value = q; await app.ctx.sendAI(); };
  app.calls = () => calls;
  app.used = () => app.ctx.getUsage('ai');
  return app;
}

(async () => {
  // 1. Three sends on a bad connection use none of the day's ten.
  let app = pro(offline);
  for (let i = 0; i < 3; i += 1) await app.ask('how much tax?');
  assert.strictEqual(app.calls(), 3);
  assert.strictEqual(app.used(), 0, 'failed sends are not counted, got ' + app.used());

  // 2. The service answers with an error or with its own limit note and no reply: not counted either.
  app.fetchImpl = async () => ({ json: async () => ({ error: 'upstream' }) });
  await app.ask('hello');
  app.fetchImpl = async () => ({ json: async () => ({ error: 'daily_limit_reached', message: 'Limit reached' }) });
  await app.ask('hello');
  assert.strictEqual(app.used(), 0);

  // 3. Ten answered questions are all allowed; the eleventh is stopped on the phone without a call.
  app.fetchImpl = answer('Here you go');
  const before = app.calls();
  for (let i = 0; i < 10; i += 1) await app.ask('question ' + i);
  assert.strictEqual(app.calls() - before, 10, 'all ten went out');
  assert.strictEqual(app.used(), 10, 'each answered question counts once');
  assert.ok(/Here you go/.test(app.el('ai-msgs').innerHTML));
  await app.ask('one more');
  assert.strictEqual(app.calls() - before, 10, 'the eleventh is not sent');
  assert.ok(/limit reached/i.test(app.el('ai-usage-badge').textContent), app.el('ai-usage-badge').textContent);

  // 4. The day is the user's day. Ten used at 11:00 pm in India; at 12:30 am the new day's ten are there.
  clock.now = Date.parse('2026-12-18T17:30:00Z');            // 11:00 pm, 18 Dec, India
  app = pro(answer('ok'));
  assert.strictEqual(app.ctx.getTodayKey(), '2026-12-18');
  for (let i = 0; i < 10; i += 1) await app.ask('q' + i);
  assert.strictEqual(app.ctx.checkLimit('ai'), false, 'ten used tonight');
  clock.now = Date.parse('2026-12-18T19:00:00Z');            // 12:30 am, 19 Dec, India (still 18 Dec in UTC)
  assert.strictEqual(app.ctx.getTodayKey(), '2026-12-19', 'the day key follows the phone, got ' + app.ctx.getTodayKey());
  assert.strictEqual(app.ctx.checkLimit('ai'), true, 'a new day has started for this user');
  // ...and it does not start early: at 6:00 am on the 19th it is still the 19th's count.
  await app.ask('morning');
  clock.now = Date.parse('2026-12-19T00:30:00Z');            // 6:00 am, 19 Dec, India (a new day in UTC)
  assert.strictEqual(app.ctx.getTodayKey(), '2026-12-19');
  assert.strictEqual(app.used(), 1, 'the UTC midnight does not reset the count');

  console.log('b9-ai-count.test: all 4 scenarios pass');
})().catch(e => { console.error('FAIL', e && e.message ? e.message : e); process.exit(1); });

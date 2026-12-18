// Artha B7: the PIN is not kept in readable form, the wait after five wrong PINs is real,
// and nobody who already has a PIN is locked out by the change.
const assert = require('assert');
const { loadApp } = require('./support/app.cjs');

const b64 = s => Buffer.from(s, 'binary').toString('base64');
const unb64 = s => Buffer.from(String(s), 'base64').toString('binary');

// A clock the test can move (the 30-second wait).
const clock = { now: Date.parse('2026-12-18T10:00:00Z') };
class FakeDate extends Date {
  constructor(...a) { if (a.length) super(...a); else super(clock.now); }
  static now() { return clock.now; }
}

function open(storage, extra) {
  const app = loadApp({ storage: storage || {}, globals: Object.assign({ Date: FakeDate }, extra || {}) });
  app.unlocked = () => app.body.classList.contains('unlocked');
  app.lockMsg = () => app.el('pin-lock-msg').textContent;
  /** Types six digits on the lock screen and waits until the app has answered (opened, or cleared the dots). */
  app.tryPin = async pin => {
    for (const d of pin) app.ctx.pinLockKey(d);
    await app.until(() => app.unlocked() || app.run('pinLockEntry') === '', 'the lock screen to answer');
    return app.unlocked();
  };
  /** Goes through "Create your PIN" and "Confirm your PIN". */
  app.setPin = async pin => {
    for (const d of pin) app.ctx.pinSetupKey(d);
    await app.until(() => app.run('pinSetupPhase') === 'confirm' && app.run('pinSetupEntry') === '', 'the confirm step');
    for (const d of pin) app.ctx.pinSetupKey(d);
    await app.until(() => app.storage.getItem('ar_pin') !== null && app.unlocked(), 'the PIN to be saved');
    return app.storage.getItem('ar_pin');
  };
  return app;
}

(async () => {
  // 1. A new PIN is not stored in a form that can be read back.
  let app = open();
  const stored = await app.setPin('123456');
  assert.notStrictEqual(stored, b64('123456'), 'the PIN is not stored as base64');
  assert.ok(!stored.includes('123456') && !unb64(stored).includes('123456'), 'the stored value does not hold the PIN: ' + stored);
  const again = await open().setPin('123456');
  assert.notStrictEqual(again, stored, 'the same PIN on two phones is stored differently');
  assert.strictEqual(app.el('pin-setup-msg').textContent, '✓ PIN saved!');

  // 2. That PIN opens the app after a reload; a wrong one does not.
  app = open({ ar_pin: stored, ar_onboarded: '1' });
  assert.strictEqual(await app.tryPin('000000'), false);
  assert.ok(/Incorrect PIN · 4 attempts left/.test(app.lockMsg()), app.lockMsg());
  assert.strictEqual(await app.tryPin('123456'), true, 'the right PIN opens the app');

  // 3. Someone who saved a PIN before this change still gets in, and their PIN is then stored the new way.
  const old = b64('654321');
  app = open({ ar_pin: old, ar_onboarded: '1' });
  assert.strictEqual(await app.tryPin('111111'), false);
  assert.strictEqual(app.storage.getItem('ar_pin'), old, 'a wrong PIN changes nothing');
  assert.strictEqual(await app.tryPin('654321'), true, 'the old PIN still opens the app');
  await app.until(() => app.storage.getItem('ar_pin') !== old, 'the old PIN to be stored the new way');
  const moved = app.storage.getItem('ar_pin');
  assert.ok(!unb64(moved).includes('654321') && !moved.includes('654321'), 'after one unlock the old readable PIN is gone: ' + moved);
  app = open({ ar_pin: moved, ar_onboarded: '1' });
  assert.strictEqual(await app.tryPin('654320'), false);
  assert.strictEqual(await app.tryPin('654321'), true, 'and the same PIN keeps working afterwards');

  // 4. Five wrong PINs: the 30 seconds are enforced, also for the right PIN, also after closing and reopening.
  app = open({ ar_pin: stored, ar_onboarded: '1' });
  for (let i = 0; i < 5; i += 1) assert.strictEqual(await app.tryPin('00000' + i), false);
  assert.ok(/Try again in 30s/.test(app.lockMsg()), app.lockMsg());
  assert.strictEqual(await app.tryPin('123456'), false, 'the right PIN does not open the app during the wait');
  assert.ok(/Try again in \d+s/.test(app.lockMsg()), app.lockMsg());
  clock.now += 10000;
  const reopened = open(app.storage.dump());
  assert.strictEqual(await reopened.tryPin('123456'), false, 'reopening the app does not skip the wait');
  assert.ok(/Try again in 20s/.test(reopened.lockMsg()), reopened.lockMsg());
  clock.now += 21000;
  assert.strictEqual(await reopened.tryPin('123456'), true, 'after 30 seconds the right PIN opens the app');
  assert.strictEqual(reopened.storage.getItem('ar_pin_try'), null, 'a good unlock clears the count');

  // 5. The wait can never be longer than 30 seconds, whatever the phone's clock does.
  app = open({ ar_pin: stored, ar_onboarded: '1', ar_pin_try: JSON.stringify({ n: 9, until: clock.now + 86400000 }) });
  assert.strictEqual(await app.tryPin('123456'), false);
  assert.ok(/Try again in 30s/.test(app.lockMsg()), app.lockMsg());
  clock.now += 31000;
  assert.strictEqual(await app.tryPin('123456'), true, 'a clock set back does not lock the owner out');
  // ...and a damaged counter is ignored.
  app = open({ ar_pin: stored, ar_onboarded: '1', ar_pin_try: '{broken' });
  assert.strictEqual(await app.tryPin('123456'), true);

  // 6. A browser without WebCrypto: setting and using a PIN still works (kept the old way), nobody is locked out.
  const noSubtle = { crypto: { getRandomValues: a => a } };
  app = open({}, noSubtle);
  const plain = await app.setPin('222333');
  assert.ok(plain, 'a PIN was saved');
  app = open({ ar_pin: plain, ar_onboarded: '1' }, noSubtle);
  assert.strictEqual(await app.tryPin('222334'), false);
  assert.strictEqual(await app.tryPin('222333'), true);
  // ...and if that phone later gets WebCrypto, the PIN moves to the new form on the next unlock.
  app = open({ ar_pin: plain, ar_onboarded: '1' });
  assert.strictEqual(await app.tryPin('222333'), true);
  await app.until(() => app.storage.getItem('ar_pin') !== plain, 'the PIN to be stored the new way');

  // 7. Changing the PIN from Settings stores the new one the new way and the old one stops working.
  app = open({ ar_pin: stored, ar_onboarded: '1' });
  app.ctx.showPinChange();
  const changed = await app.setPin('777888');
  app = open({ ar_pin: changed, ar_onboarded: '1' });
  assert.strictEqual(await app.tryPin('123456'), false);
  assert.strictEqual(await app.tryPin('777888'), true);

  console.log('b7-pin.test: all 7 scenarios pass');
})().catch(e => { console.error('FAIL', e && e.message ? e.message : e); process.exit(1); });

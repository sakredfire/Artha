// Runs whatsnew.js: the "what's new" line (never on a first run, once per version) and the feedback link.
const assert = require('assert');
const W = require('../whatsnew.js');

// 1. First run: record quietly, never show.
assert.strictEqual(W.action(null, false), 'stamp');
// 2. Someone who used Artha before and has not seen this version: show once.
assert.strictEqual(W.action(null, true), 'show');
assert.strictEqual(W.action('5.0.13', true), 'show');
// 3. Seen (or dismissed) this version: nothing.
assert.strictEqual(W.action(W.APP_VERSION, true), 'none');
assert.strictEqual(W.action(W.APP_VERSION, false), 'none');

// 4. startup()/dismiss() against an in-memory storage (no ar_onboarded at load = first run).
const m = new Map();
const mem = { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
assert.strictEqual(W.startup(mem), false);
assert.strictEqual(m.get(W.SEEN_KEY), W.APP_VERSION);
m.set(W.SEEN_KEY, '5.0.13');
W.dismiss(mem);
assert.strictEqual(m.get(W.SEEN_KEY), W.APP_VERSION);

// 5. Feedback goes to the address the privacy page already lists, with the version.
const href = W.feedbackHref('9.9', 'HI');
assert.ok(href.startsWith('mailto:sakredfamily@gmail.com?subject='));
assert.ok(decodeURIComponent(href).includes('Sakred Artha feedback v9.9'));
assert.ok(decodeURIComponent(href).includes('HI'));

console.log('whatsnew.test: all passed');

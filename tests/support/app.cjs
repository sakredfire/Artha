// Loads the app's own inline script from index.html into a sandbox with a small fake page, so tests can
// call the real functions. Not a browser: elements only remember what was written to them.
const fs = require('fs'), path = require('path'), vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');

function mainScript() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const m = html.match(/<script>\r?\n([\s\S]*?)<\/script>/);
  if (!m) throw new Error('inline script not found in index.html');
  return m[1];
}

function memStorage(init) {
  const m = new Map(Object.entries(init || {}));
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: k => { m.delete(k); },
    keys: () => Array.from(m.keys()),
    dump: () => Object.fromEntries(m)
  };
}

function makeEl(id) {
  const cls = new Set();
  const el = {
    id: id || '', innerHTML: '', textContent: '', value: '', disabled: false, style: {}, dataset: {},
    children: [], scrollTop: 0, scrollHeight: 0, files: null,
    classList: {
      add: (...a) => a.forEach(c => cls.add(c)),
      remove: (...a) => a.forEach(c => cls.delete(c)),
      toggle: (c, on) => { const want = on === undefined ? !cls.has(c) : !!on; if (want) cls.add(c); else cls.delete(c); return want; },
      contains: c => cls.has(c)
    },
    addEventListener() {}, removeEventListener() {}, focus() {}, click() {}, setAttribute() {}, getAttribute() { return null; },
    appendChild(c) { el.children.push(c); return c; },
    remove() { el.removed = true; },
    querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }
  };
  return el;
}

/** opts: storage (object of start values), missing (ids that are not on the page), fetch, confirm, prompt,
 *  globals (extra window properties, set before any script runs), scripts (app files to run first) */
function loadApp(opts) {
  opts = opts || {};
  const els = new Map();
  const missing = new Set(opts.missing || []);
  const timers = [];
  const alerts = [];
  const listeners = { window: {}, document: {} };
  const queries = new Map();   // selector -> elements that querySelectorAll returns
  const byId = id => {
    if (missing.has(id)) return null;
    if (!els.has(id) || els.get(id).removed) els.set(id, makeEl(id));
    return els.get(id);
  };
  const body = makeEl('body');
  const document = {
    body, referrer: '', visibilityState: 'visible', title: '',
    getElementById: byId,
    createElement: () => makeEl(''),
    querySelector: sel => byId('q:' + sel),
    querySelectorAll: sel => queries.get(sel) || [],
    addEventListener: (t, f) => { (listeners.document[t] = listeners.document[t] || []).push(f); }
  };
  const storage = memStorage(opts.storage);
  const sandbox = {
    document, localStorage: storage, sessionStorage: memStorage(),
    navigator: { onLine: true, clipboard: { writeText: async () => {} } },
    location: { hostname: 'localhost', reload() { sandbox.reloaded = true; } },
    console: { log() {}, warn() {}, error() {} },
    alert: m => { alerts.push(String(m)); },
    confirm: opts.confirm || (() => true),
    prompt: opts.prompt || (() => null),
    setTimeout: (f, ms) => { timers.push({ f, ms: ms || 0 }); return timers.length; },
    clearTimeout() {}, setInterval() { return 0; }, clearInterval() {},
    fetch: opts.fetch || (async () => { throw new Error('offline'); }),
    btoa: s => Buffer.from(String(s), 'binary').toString('base64'),
    atob: s => Buffer.from(String(s), 'base64').toString('binary'),
    crypto: globalThis.crypto, TextEncoder, URL, Blob,
    jspdf: { jsPDF: function () {} },
    addEventListener: (t, f) => { (listeners.window[t] = listeners.window[t] || []).push(f); },
    reloaded: false
  };
  Object.assign(sandbox, opts.globals || {});
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  for (const f of opts.scripts || []) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  vm.runInContext(mainScript(), ctx, { filename: 'index.html(inline)' });
  return {
    ctx, els, el: byId, body, storage, alerts, listeners, timers, queries, makeEl,
    run: code => vm.runInContext(code, ctx),
    /** Runs every waiting timer (and the ones they start), oldest first. upTo: only timers set for at most
     *  that many milliseconds (so a "clear this message in 30 seconds" timer can be left waiting). */
    flushTimers(max, upTo) {
      let n = 0;
      for (;;) {
        const i = timers.findIndex(t => upTo === undefined || t.ms <= upTo);
        if (i === -1 || n >= (max || 200)) return n;
        const t = timers.splice(i, 1)[0]; n += 1; t.f();
      }
    },
    /** Waits (real time) until done() is true, running short timers on the way. For code that awaits WebCrypto. */
    async until(done, what, upTo) {
      const end = Date.now() + 10000;
      for (;;) {
        this.flushTimers(200, upTo === undefined ? 1000 : upTo);
        if (done()) return;
        if (Date.now() > end) throw new Error('timed out waiting for: ' + (what || 'condition'));
        await new Promise(r => setTimeout(r, 5));
      }
    },
    /** Everything written as HTML anywhere on the fake page, joined. */
    allHtml() {
      const out = [];
      const walk = e => { if (e.innerHTML) out.push(e.innerHTML); e.children.forEach(walk); };
      els.forEach(walk); walk(body);
      return out.join('\n');
    }
  };
}

module.exports = { loadApp, memStorage, mainScript, ROOT };

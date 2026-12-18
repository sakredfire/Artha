// Artha B6: text typed into the app, or loaded from a backup file, must be shown as text, never as live HTML.
// Runs the app's own inline script (tests/support/app.cjs) and looks at what each screen writes to the page.
const assert = require('assert');
const { loadApp } = require('./support/app.cjs');
const Backup = require('../backup.js');

const P_TAG = '<img src=x onerror=PWNED()>';
const P_ATTR = '"><svg onload=PWNED()>';
const P_QUOTE = "x' onmouseover='PWNED()";
const SHOWN_TAG = '&lt;img src=x onerror=PWNED()&gt;';
const today = new Date().toISOString().slice(0, 10);

// The only tags the app's own row templates use. Anything else in a list means typed text became markup.
const OWN_TAGS = ['div', 'span', 'button', 'br', 'strong', 'option'];
const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/** Fails if `html` holds a tag or an event handler that the hostile values created, or an onclick that runs PWNED. */
function mustBeInert(html, where) {
  const tagRe = /<\s*([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let m;
  while ((m = tagRe.exec(html))) {
    const tag = m[1].toLowerCase(), attrs = m[2];
    assert.ok(OWN_TAGS.includes(tag), where + ': typed text became a live <' + tag + '> tag');
    const attrRe = /\s(on[a-z]+)\s*=\s*("([^"]*)"|'([^']*)'|[^\s>]+)/gi;
    let a;
    while ((a = attrRe.exec(attrs))) {
      assert.strictEqual(a[1].toLowerCase(), 'onclick', where + ': typed text added an ' + a[1] + ' handler');
      const code = decode(a[3] !== undefined ? a[3] : (a[4] !== undefined ? a[4] : a[2]));
      let pwned = false;
      const sb = new Proxy({}, {
        has: () => true,
        get: (t, k) => (k === Symbol.unscopables ? undefined : (k === 'PWNED' ? () => { pwned = true; } : () => {}))
      });
      try { new Function('sb', 'with (sb) {' + code + '}')(sb); } catch (e) { /* a broken handler runs nothing */ }
      assert.ok(!pwned, where + ': a tap would run code from the data: ' + code);
    }
  }
  assert.ok(!/<[^>]*PWNED/.test(html.replace(/onclick="[^"]*"/g, '')), where + ': hostile text sits inside a tag');
}

(async () => {
  // ── 1. Typed text ──
  let app = loadApp({ scripts: ['backup.js'] });
  const set = (id, v) => { app.el(id).value = v; };

  // Receipt scanner: vendor and category are free text.
  set('vendor', P_TAG); set('amount', '10'); set('expense-cat', P_ATTR);
  app.ctx.saveExpense();
  mustBeInert(app.el('receipts-list').innerHTML, 'typed expense');
  assert.ok(app.el('receipts-list').innerHTML.includes(SHOWN_TAG), 'the vendor is still shown, as text');

  // Income log: description, client and category.
  set('log-amount', '100'); set('log-category', '💻 ' + P_TAG); set('log-desc', P_TAG); set('log-client', P_ATTR); set('log-date', today);
  app.ctx.submitLog();
  mustBeInert(app.el('income-entries-list').innerHTML, 'typed income (income list)');
  mustBeInert(app.el('home-recent-list').innerHTML, 'typed income (home list)');
  mustBeInert(app.el('home-source-breakdown').innerHTML, 'typed income (source breakdown)');
  app.ctx.renderClientScores();
  mustBeInert(app.el('client-list-container').innerHTML, 'typed client name');
  assert.ok(app.el('income-entries-list').innerHTML.includes(SHOWN_TAG));

  // Goals and invoices (typed into prompts).
  let answers = [P_TAG, '500', P_ATTR];
  app.ctx.prompt = () => answers.shift();
  app.ctx.showNewGoalModal();
  mustBeInert(app.el('goals-list').innerHTML, 'typed goal');
  assert.ok(app.el('goals-list').innerHTML.includes(SHOWN_TAG));
  answers = [P_QUOTE, '900', P_TAG];
  app.ctx.showNewInvoiceModal();
  mustBeInert(app.el('invoices-list').innerHTML, 'typed invoice');

  // Rental and bank report: note, name and PAN are free text.
  set('rm-amount', '500'); set('rm-source-type', '🏠 ' + P_TAG); set('rm-month', P_ATTR); set('rm-desc', P_TAG);
  app.ctx.rmAddEntry();
  mustBeInert(app.el('rm-entry-list').innerHTML, 'typed rental entry');
  set('rm-rname', P_TAG); set('rm-rpan', P_ATTR); set('rm-rpurpose', 'Loan'); set('rm-rbank', 'Bank');
  app.ctx.rmPreviewReport();
  mustBeInert(app.el('rm-preview-content').innerHTML, 'typed report name');
  // ...and the "Downloaded" note repeats the file name, which holds the typed name.
  app.ctx.pdfSave({ save() {} }, 'Sakred_Artha_Income_Summary_' + P_TAG + '.pdf');
  mustBeInert(app.allHtml(), 'download note');

  // Stacks AI: the question typed, and whatever the AI service answers.
  app = loadApp({
    scripts: ['backup.js'],
    fetch: async () => ({ json: async () => ({ content: [{ text: 'Line one ' + P_TAG + '\nLine two' }] }) })
  });
  app.el('ai-inp').value = P_TAG;
  await app.ctx.sendAI();
  mustBeInert(app.el('ai-msgs').innerHTML, 'AI chat');
  assert.ok(app.el('ai-msgs').innerHTML.includes(SHOWN_TAG), 'the question is still shown, as text');
  assert.ok(/Line one .*<br>Line two/.test(app.el('ai-msgs').innerHTML), 'line breaks in the answer still work');
  app = loadApp({ fetch: async () => ({ json: async () => ({ error: 'daily_limit_reached', message: P_TAG }) }) });
  app.el('ai-inp').value = 'hello';
  await app.ctx.sendAI();
  mustBeInert(app.el('ai-msgs').innerHTML, 'AI limit message');

  // ── 2. Text loaded from a backup file (every field hostile, also the ones the app writes as numbers) ──
  const file = JSON.stringify({
    kind: 'sakred-artha-backup', version: 2, exportedAt: new Date().toISOString(), app: 'Sakred Artha',
    data: {
      ar_profile: JSON.stringify({ name: P_TAG, city: P_ATTR, hustle: P_TAG, avatar: P_TAG }),
      incomeEntries: JSON.stringify([
        { id: 'PWNED()', amount: P_TAG, category: P_TAG, desc: P_TAG, client: P_ATTR, date: today + P_TAG },
        { id: 2, amount: 100, category: P_ATTR, desc: P_QUOTE, client: P_TAG, date: today }
      ]),
      expenses: JSON.stringify([{ vendor: P_TAG, amount: 5, cat: P_ATTR, date: P_TAG }]),
      moods: JSON.stringify([{ date: today, mood: P_TAG }]),
      rmEntries: JSON.stringify([
        { id: 'PWNED()', amount: P_TAG, sourceType: '🏠 ' + P_TAG, month: P_ATTR, desc: P_TAG, date: today },
        { id: '0);PWNED();(0', amount: 5, sourceType: P_QUOTE, month: P_TAG, desc: P_ATTR, date: today }
      ]),
      ar_goals: JSON.stringify([
        { id: 'PWNED()', name: P_TAG, target: 100, current: 1, deadline: P_ATTR, emoji: P_TAG },
        { id: '1" onmouseover="PWNED()', name: P_ATTR, target: P_TAG, current: P_TAG, deadline: P_TAG, emoji: P_ATTR }
      ]),
      ar_invoices: JSON.stringify([
        { id: 'PWNED()', num: P_TAG, client: P_ATTR, amount: P_TAG, desc: 'x', status: P_TAG, date: P_ATTR },
        { id: '0);PWNED();(0', num: P_ATTR, client: P_TAG, amount: 7, desc: 'x', status: 'Sent', date: P_TAG }
      ])
    }
  });
  const parsed = Backup.parse(file);
  assert.ok(parsed.ok, 'the file is a well-formed backup, so restore accepts it: ' + parsed.reason);
  app = loadApp({ scripts: ['backup.js'] });
  app.ctx.ArthaBackup.apply(app.storage, parsed.entries);
  // The page reloads after a restore: start again on the restored storage and let the page-load code run.
  app = loadApp({ scripts: ['backup.js'], storage: app.storage.dump() });
  app.listeners.window.DOMContentLoaded.forEach(f => f());
  mustBeInert(app.allHtml(), 'restored backup, at page load');
  for (const screen of ['home', 'income', 'clients', 'receipt', 'rental', 'goals', 'invoices', 'mood', 'tax']) {
    app.ctx.showScreen(screen);
  }
  app.ctx.renderMoodInsight(); app.ctx.updateMoodDisplay(); app.ctx.rmPreviewReport();
  for (const id of ['receipts-list', 'home-mood-insight', 'mood-history', 'client-list-container', 'income-entries-list',
    'home-recent-list', 'home-source-breakdown', 'rm-entry-list', 'rm-preview-content', 'goals-list', 'invoices-list']) {
    assert.ok(app.el(id).innerHTML, id + ' was drawn');
    mustBeInert(app.el(id).innerHTML, 'restored backup, ' + id);
  }
  mustBeInert(app.allHtml(), 'restored backup, whole page');
  assert.ok(app.el('receipts-list').innerHTML.includes(SHOWN_TAG), 'restored text is still shown, as text');

  // ── 3. Ordinary records look the same as before, and their buttons still work ──
  app = loadApp({
    storage: {
      ar_goals: JSON.stringify([{ id: 1765000000000, name: 'Buy Laptop', target: 50000, current: 1000, deadline: 'Jun 2027', emoji: '🎯' }]),
      ar_invoices: JSON.stringify([{ id: 1765000000001, num: 'INV-044', client: 'Asha & Co', amount: 1200, desc: 'Services', status: 'Sent', date: 'Dec 1' }])
    }
  });
  app.ctx.renderGoals(); app.ctx.renderInvoices();
  assert.ok(app.el('goals-list').innerHTML.includes('onclick="addGoalProgress(1765000000000)"'));
  assert.ok(app.el('goals-list').innerHTML.includes('<div class="goal-name">Buy Laptop</div>'));
  assert.ok(app.el('invoices-list').innerHTML.includes('onclick="cycleInvoiceStatus(1765000000001)"'));
  assert.ok(app.el('invoices-list').innerHTML.includes('INV-044 · Asha &amp; Co'));
  assert.ok(app.el('invoices-list').innerHTML.includes('₹1,200 · Dec 1'));

  console.log('b6-escape.test: typed text and backup text are shown as text');
})().catch(e => { console.error('FAIL', e && e.message ? e.message : e); process.exit(1); });

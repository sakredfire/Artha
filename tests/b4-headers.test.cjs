// Artha B4: the day a host starts applying _headers, buying Pro and confirming the purchase must still work.
// Reads the addresses out of the app's own code, so the policy cannot drift away from what the code calls.
const fs = require('fs'), path = require('path'), assert = require('assert');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const headers = read('_headers');
const line = name => {
  const m = headers.match(new RegExp('^\\s*' + name + ':\\s*(.+)$', 'm'));
  assert.ok(m, '_headers has a ' + name + ' line');
  return m[1].trim();
};
const origin = u => new URL(u).origin;
const constant = (file, name) => {
  const m = read(file).match(new RegExp(name + "\\s*=\\s*'(https://[^']+)'"));
  assert.ok(m, name + ' found in ' + file);
  return m[1];
};

// 1. Google Play's purchase sheet is opened with the browser's Payment Request feature: it must be allowed for this site.
const perms = line('Permissions-Policy');
const payment = (perms.match(/payment=\(([^)]*)\)/) || [])[1];
assert.ok(payment !== undefined, 'Permissions-Policy names payment');
assert.ok(/\bself\b|\*/.test(payment), 'payment is allowed for this site, got payment=(' + payment + ')');
// ...and nothing else was loosened on the way.
assert.ok(/microphone=\(self\)/.test(perms) && /camera=\(self\)/.test(perms) && /geolocation=\(\)/.test(perms), perms);

// 2. Every server the code calls is on the connect-src list.
const csp = line('Content-Security-Policy');
const connect = ((csp.match(/connect-src ([^;]+)/) || [])[1] || '').split(/\s+/);
const ackUrl = constant('billing.js', 'ACK_URL');
const aiUrl = constant('index.html', 'WORKER_URL');
const playMethod = constant('billing.js', 'PLAY_BILLING_METHOD');
assert.ok(connect.includes("'self'"), 'connect-src keeps self');
assert.ok(connect.includes(origin(aiUrl)), 'connect-src allows the AI route the code calls');
assert.ok(connect.includes(origin(ackUrl)), 'connect-src allows the purchase confirmation route the code calls (' + origin(ackUrl) + ')');
assert.ok(connect.includes(origin(playMethod)), 'connect-src allows the Google Play payment method the code names');

// 2b. sw.js fetches the page's fonts and scripts itself, and a service worker's fetches are judged by connect-src:
// every outside host index.html loads from must be there too, and Tesseract needs WebAssembly.
const pageHosts = [...new Set((read('index.html').match(/(?:src|href)="(https:\/\/[^"]+)"/g) || []).map(a => origin(a.replace(/^(?:src|href)="|"$/g, ''))))];
assert.ok(pageHosts.length >= 3, 'the page still loads its fonts and libraries from outside hosts');
pageHosts.forEach(h => assert.ok(connect.includes(h), 'connect-src allows ' + h + ', which sw.js fetches for the page'));
assert.ok(connect.includes('https://fonts.gstatic.com'), 'the font files themselves (linked from the font stylesheet)');
assert.ok(/script-src [^;]*'wasm-unsafe-eval'/.test(csp), "script-src allows WebAssembly for the receipt scanner");

// 3. No address the code does not use was added.
const known = ["'self'", origin(aiUrl), origin(ackUrl), origin(playMethod), ...pageHosts, 'https://fonts.gstatic.com'];
connect.forEach(src => assert.ok(known.includes(src), 'connect-src holds only addresses the code calls, found ' + src));

console.log('b4-headers.test: all passed');

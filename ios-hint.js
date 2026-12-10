// Sakred iPhone / iPad "Add to Home Screen" hint. Shared file: the master copy is
// tools/ios-install-hint/ios-hint.js; each app carries an unchanged copy.
//   <script src="./ios-hint.js" data-name="App Name" defer></script>
// iPhones never show an install prompt, so this shows one small bar at the bottom of the page:
// only on iPhone / iPad, only in a browser tab (never once installed), only until it is closed.
// No network calls, no cookies; one localStorage key remembers that it was closed.
(function () {
  'use strict';
  var KEY = 'sakred_ios_hint_closed';
  var TEXT = {
    en: ['Put {name} on your Home Screen', 'Tap Share {icon}, then "Add to Home Screen".', 'Close'],
    es: ['Pon {name} en tu pantalla de inicio', 'Toca Compartir {icon} y luego "Agregar a inicio".', 'Cerrar'],
    id: ['Pasang {name} di Layar Utama', 'Ketuk Bagikan {icon}, lalu "Tambah ke Layar Utama".', 'Tutup'],
    hi: ['{name} को होम स्क्रीन पर रखें', 'Share {icon} दबाएँ, फिर "Add to Home Screen" चुनें।', 'बंद करें'],
    gu: ['{name} ને હોમ સ્ક્રીન પર મૂકો', 'Share {icon} દબાવો, પછી "Add to Home Screen" પસંદ કરો.', 'બંધ કરો']
  };

  function isIOS(nav) {
    var ua = String(nav.userAgent || '').toLowerCase();
    if (/iphone|ipod|ipad/.test(ua)) return true;
    // iPadOS reports itself as a Mac; a Mac with a touch screen is an iPad.
    return /mac/.test(String(nav.platform || '').toLowerCase()) && nav.maxTouchPoints > 1;
  }
  function isInAppBrowser(nav) {
    // Pages opened inside Facebook, Instagram, etc. have no "Add to Home Screen".
    return /fban|fbav|instagram|line\/|micromessenger|tiktok|snapchat|gsa\//i.test(String(nav.userAgent || ''));
  }
  function isInstalled(win) {
    if (win.navigator.standalone === true) return true;
    try { return !!(win.matchMedia && win.matchMedia('(display-mode: standalone)').matches); } catch (e) { return false; }
  }
  function wasClosed(win) {
    try { return win.localStorage.getItem(KEY) === '1'; } catch (e) { return false; }
  }
  function shouldShow(win) {
    return isIOS(win.navigator) && !isInAppBrowser(win.navigator) && !isInstalled(win) && !wasClosed(win);
  }

  var script = document.currentScript;
  var name = (script && script.getAttribute('data-name')) || document.title || 'this app';

  function show() {
    if (!shouldShow(window) || document.getElementById('sakred-ios-hint')) return;
    var lang = String(document.documentElement.lang || 'en').toLowerCase().slice(0, 2);
    var t = TEXT[lang] || TEXT.en;

    var bar = document.createElement('div');
    bar.id = 'sakred-ios-hint';
    bar.setAttribute('role', 'status');
    var s = bar.style;
    s.position = 'fixed'; s.left = '12px'; s.right = '12px';
    s.bottom = 'calc(12px + env(safe-area-inset-bottom, 0px))';
    s.zIndex = '2147483000'; s.display = 'flex'; s.alignItems = 'center'; s.gap = '10px';
    s.padding = '12px 12px 12px 14px'; s.borderRadius = '14px';
    s.background = '#1c1c1e'; s.color = '#ffffff';
    s.boxShadow = '0 6px 24px rgba(0,0,0,.35)';
    s.font = '14px/1.35 -apple-system, system-ui, sans-serif';
    s.maxWidth = '520px'; s.margin = '0 auto';

    var body = document.createElement('div');
    body.style.flex = '1';
    var title = document.createElement('div');
    title.style.fontWeight = '600';
    title.textContent = t[0].replace('{name}', name);
    var line = document.createElement('div');
    line.style.opacity = '.85';
    var parts = t[1].split('{icon}');
    line.appendChild(document.createTextNode(parts[0]));
    var svgNS = 'http://www.w3.org/2000/svg';
    var icon = document.createElementNS(svgNS, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('width', '16'); icon.setAttribute('height', '16');
    icon.setAttribute('fill', 'none'); icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '2'); icon.setAttribute('stroke-linecap', 'round');
    icon.setAttribute('stroke-linejoin', 'round'); icon.setAttribute('aria-hidden', 'true');
    icon.style.verticalAlign = '-3px';
    var path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', 'M12 15V3M8 7l4-4 4 4M5 11v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8');
    icon.appendChild(path);
    line.appendChild(icon);
    line.appendChild(document.createTextNode(parts[1] || ''));
    body.appendChild(title); body.appendChild(line);

    var close = document.createElement('button');
    close.type = 'button';
    close.setAttribute('aria-label', t[2]);
    close.textContent = '×';
    var c = close.style;
    c.border = '0'; c.background = 'transparent'; c.color = '#ffffff'; c.opacity = '.8';
    c.font = '24px/1 -apple-system, system-ui, sans-serif';
    c.width = '44px'; c.height = '44px'; c.padding = '0'; c.cursor = 'pointer'; c.flex = 'none';
    close.addEventListener('click', function () {
      try { window.localStorage.setItem(KEY, '1'); } catch (e) { /* private mode: closes for this visit only */ }
      if (bar.parentNode) bar.parentNode.removeChild(bar);
    });

    bar.appendChild(body); bar.appendChild(close);
    document.body.appendChild(bar);
  }

  // Wait a few seconds so the bar never covers a first-run screen while it is loading.
  function start() { window.setTimeout(show, 4000); }
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start);
})();

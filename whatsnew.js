// Sakred Artha: version, feedback link and one "what's new" line per version (product polish Job 6, 2026-11-26).
// Classic script (index.html is not a module): exposes window.ArthaWhatsNew.
// - Feedback is a plain mailto to the address the privacy page and Grievance Officer line already use,
//   with the version in the subject. The app itself sends nothing.
// - "What's new" shows once per version to someone who used Artha before, never on a first run,
//   and hides for good when dismissed. Kept in this phone's localStorage only.
(function () {
  'use strict';

  var APP_VERSION = '5.0.14'; // v5.0 app, web build 14 (same number as ?v= and the service worker cache)
  var FEEDBACK_EMAIL = 'sakredfamily@gmail.com';
  var SEEN_KEY = 'ar_whatsnew_seen';
  // Facts from git log: d98e58b (2026-11-19) backup + restore; this build adds the feedback link.
  var LINE = 'New: back up your records to a file and restore them on a new phone (Settings → Backup). You can also send us feedback from Settings.';

  function feedbackHref(version, lang) {
    var v = version || APP_VERSION;
    var subject = 'Sakred Artha feedback v' + v;
    var body = '\n\n---\nSakred Artha v' + v + (lang ? ' · ' + lang : '');
    return 'mailto:' + FEEDBACK_EMAIL + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
  }

  /** 'show' = returning user, not seen this version; 'stamp' = first run, record quietly; 'none' = seen. */
  function action(seen, usedBefore, version) {
    var v = version || APP_VERSION;
    if (seen === v) return 'none';
    if (!seen && !usedBefore) return 'stamp';
    return 'show';
  }

  function read(storage, key) { try { return storage ? storage.getItem(key) : null; } catch (e) { return null; } }
  function write(storage, key, val) { try { if (storage) storage.setItem(key, val); } catch (e) { /* storage blocked */ } }

  var store = typeof localStorage !== 'undefined' ? localStorage : null;
  // Read when the page loads, before onboarding can set it: true only for someone who used Artha before.
  var usedBefore = !!read(store, 'ar_onboarded');

  /** Called once the app is unlocked: returns true when the line should show. */
  function startup(storage) {
    var s = storage || store;
    var a = action(read(s, SEEN_KEY), usedBefore);
    if (a === 'stamp') write(s, SEEN_KEY, APP_VERSION);
    return a === 'show';
  }
  function dismiss(storage) { write(storage || store, SEEN_KEY, APP_VERSION); }

  var api = { APP_VERSION: APP_VERSION, FEEDBACK_EMAIL: FEEDBACK_EMAIL, SEEN_KEY: SEEN_KEY, LINE: LINE,
    feedbackHref: feedbackHref, action: action, startup: startup, dismiss: dismiss };
  if (typeof window !== 'undefined') window.ArthaWhatsNew = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();

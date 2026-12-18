// Sakred Artha's glue for the shared Pro check (pro-check.js). A module; index.html is a classic script and
// reaches it through window.ArthaProCheck, which exists only once this file has loaded. If it never loads
// (an old browser, a failed download) the app simply carries on as before.
//
// THE GOLDEN RULE: never lock out an honest buyer. While PRO_CHECK_PUBLIC_KEY is empty nothing here asks a
// server, asks Google Play for anything, or stores anything, and the unlock codes built into the app work
// exactly as before.
//
// Where this device's Pro comes from is localStorage 'ar_tier_src':
//   'play'   a Google Play subscription. With the key set it is checked with the purchase token.
//   'code'   an unlock code. A code the SERVER accepted is checked again later with that code and this
//            install's random id ('ar_pro_code' and 'ar_pro_id' are written only then). A code from the list
//            built into the app is checked on the device only: it is never sent anywhere and never held back.
//   (unset)  an activation from before Nov 2026. Never checked.
// The check never GIVES Pro by itself (only a code the user types, and the server signs a yes for, unlocks).
// It may hold Pro back ('ar_pro_hold' = 'off' | 'paused'; 'ar_tier' is left as it
// is) for a correctly signed "no" for this very purchase or code, or for a confirmed answer that ran out more
// than 14 days ago, and it lets go of the hold as soon as that reason is gone. A free trial is never held
// back. Nothing the user recorded is touched.
import { createProCheck, holdsBack, normaliseCode, newInstallId, GRACE_LINE } from './pro-check.js';
import { PRO_CHECK_PUBLIC_KEY, PRO_CHECK_URL, PRO_CHECK_APP, PRO_CHECK_STORAGE_KEY } from './pro-check-config.js';

const K = { tier: 'ar_tier', src: 'ar_tier_src', typed: 'ar_activated_code', code: 'ar_pro_code', id: 'ar_pro_id', hold: 'ar_pro_hold' };
const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

export function createArthaGate({ storage, billing = () => null, deps = {} } = {}) {
  const get = (k) => {
    try { return storage.getItem(k); } catch { return null; }
  };
  const makeCheck = () => createProCheck({
    app: PRO_CHECK_APP,
    publicKey: deps.publicKey ?? PRO_CHECK_PUBLIC_KEY,
    url: deps.url ?? PRO_CHECK_URL,
    storageKey: PRO_CHECK_STORAGE_KEY,
    storage,
    fetchImpl: deps.fetchImpl,
    now: deps.now
  });
  let lastVerdict = 'as-is';
  let busy = false;

  const paidTier = () => get(K.tier) === 'pro' || get(K.tier) === 'proplus';
  const heldAs = () => (get(K.hold) === 'off' || get(K.hold) === 'paused' ? get(K.hold) : '');

  /** True when this build has the shared check switched on (both constants filled in). */
  function switchedOn() {
    try { return makeCheck().enabled; } catch { return false; }
  }

  /** What this device's Pro rests on, as a claim for the check, or null when there is nothing to check. */
  function claimFor(playProof = null) {
    if (!paidTier()) return null;
    const src = get(K.src);
    if (src === 'play') {
      return { kind: 'play', proof: playProof && playProof.token ? { sku: String(playProof.sku || ''), token: String(playProof.token) } : null };
    }
    if (src === 'code') {
      const code = get(K.code);
      const id = get(K.id);
      if (code && ID_RE.test(String(id || '')) && normaliseCode(get(K.typed)) === code) return { kind: 'code', proof: { code, id } };
    }
    return null; // a code from the built-in list, an older activation, or not Pro at all
  }

  /** Bring the hold in line with a verdict. True when something changed. Never starts a hold while a screen is in use. */
  function follow(verdict, midScreen = false) {
    const have = heldAs();
    const want = holdsBack(verdict) && paidTier() ? verdict : '';
    if (want === have) return false;
    if (want && midScreen) return false;
    try {
      if (want) storage.setItem(K.hold, want);
      else storage.removeItem(K.hold);
    } catch {
      return false;
    }
    return true;
  }

  /**
   * Call when the app starts, each time it comes back to the front, and (midScreen) right after a purchase,
   * a restore or an accepted code. Resolves to { verdict, changed, asked }; `changed` means the hold was
   * started or let go, so the page should redraw. Never throws.
   */
  async function onFront({ midScreen = false } = {}) {
    const out = { verdict: 'as-is', changed: false, asked: false };
    if (busy) return out;
    busy = true;
    try {
      const check = makeCheck();
      if (!check.enabled) {
        out.changed = follow('as-is'); // switched off: any hold from an earlier build is let go
        lastVerdict = 'as-is';
        return out;
      }
      let playProof = null;
      if (paidTier() && get(K.src) === 'play') {
        const B = billing();
        playProof = B && typeof B.ownedProProof === 'function' ? await B.ownedProProof().catch(() => null) : null;
      }
      const claim = claimFor(playProof);
      if (!claim) {
        out.changed = follow('as-is');
        lastVerdict = 'as-is';
        return out;
      }
      const r = await check.onFront(claim, { force: midScreen, apply: (v) => { if (follow(v, midScreen)) out.changed = true; } });
      out.verdict = lastVerdict = r.verdict;
      out.asked = r.asked;
      return out;
    } catch {
      return out;
    } finally {
      busy = false;
    }
  }

  /**
   * A code that is NOT on the app's built-in list. Resolves to 'yes' (the server's signed yes: the code and
   * this install's id are kept for later checks, and index.html switches Pro on), 'no' (a signed no for this
   * code) or 'none' (check switched off, or no answer: nothing changes).
   */
  async function redeem(typed) {
    const code = normaliseCode(typed);
    if (!code) return 'none';
    try {
      const check = makeCheck();
      if (!check.enabled) return 'none';
      const id = ID_RE.test(String(get(K.id) || '')) ? get(K.id) : newInstallId();
      const { result } = await check.redeem({ kind: 'code', proof: { code, id } });
      if (result !== 'yes') return result === 'no' ? 'no' : 'none';
      // Only what the later checks need is written here; index.html switches Pro on, as for a built-in code.
      storage.setItem(K.code, code);
      storage.setItem(K.id, id);
      storage.removeItem(K.hold);
      lastVerdict = 'on';
      return 'yes';
    } catch {
      return 'none';
    }
  }

  /** After a fresh purchase or restore: the buyer has just proved the purchase, so any hold is let go. */
  function letGo() {
    try {
      if (!heldAs()) return false;
      storage.removeItem(K.hold);
      return true;
    } catch {
      return false;
    }
  }

  return {
    switchedOn,
    claimFor,
    onFront,
    redeem,
    letGo,
    heldAs,
    /** The one quiet line to show while a confirmed answer has run out but the 14 days have not, else ''. */
    graceLine: () => (lastVerdict === 'grace' ? GRACE_LINE : '')
  };
}

if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  window.ArthaProCheck = createArthaGate({ storage: localStorage, billing: () => window.ArthaBilling });
  try { window.dispatchEvent(new Event('artha-procheck-ready')); } catch (e) { /* the start-up call still runs */ }
}

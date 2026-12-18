// The app's side of the shared Pro check (server: projects/pro-check, design: PRO-CHECK-DESIGN-1215.md).
// Same file in every studio app that uses the check; keep the copies identical. Each app's own two constants
// (PRO_CHECK_PUBLIC_KEY and PRO_CHECK_URL, both shipped EMPTY) live beside it in pro-check-config.js.
//
// THE GOLDEN RULE: never lock out an honest buyer.
//   * While the public key or the address is empty this module does nothing at all: no network call, no storage
//     read or write, and every answer is 'as-is' ("carry on exactly as today").
//   * It can never GIVE Pro. It can only say "hold Pro back", and only for two reasons: a correctly signed "no"
//     from the server, for at most 3 days after it was signed ('off'), or a signed yes whose trust time ran out
//     more than 14 days ago ('paused').
//   * No answer, a network error, a timeout, a bad or missing signature, an answer for another app or another
//     purchase: all of these are "no answer", and no answer is never a no.
//   * A signed "no" that arrives now is only stored. It takes effect the next time the app starts or comes back
//     to the front, never while a screen is in use. A signed "yes" takes effect at once (it only ever gives back).
// Pure module: Web Crypto, fetch and a storage object, all of which can be handed in. Runs in the browser and in Node.

export const GRACE_DAYS = 14;
export const NO_HOLD_DAYS = 3; // a stored signed "no" holds Pro back for at most this long; then it waits for a fresh answer
export const GRACE_LINE = 'Connect once to confirm Pro';
const DAY = 86400;
const ASK_EVERY_S = DAY;   // ask at most once a day while all is well
const RETRY_AFTER_S = 300; // after a failed try, wait 5 minutes before the next one
const MAX_CLOCK_ALLOWANCE_S = 2 * DAY; // the most a device clock ahead of the server is allowed for (askedAt is not signed)
const te = new TextEncoder();

function b64u(bytes) {
  let s = '';
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64u(s) {
  const t = String(s).replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
}

/** Codes are compared in upper case with all spaces removed (the server does the same). */
export function normaliseCode(raw) {
  return String(raw ?? '').toUpperCase().replace(/\s+/g, '');
}
const canon = (kind, p) => (kind === 'play' ? String(p.token) : kind === 'stripe' ? String(p.ref) : `${normaliseCode(p.code)}|${p.id}`);

/** The mark the server puts in its signed answer for this proof. An answer with another mark is not for this purchase. */
export async function proofMark(app, kind, proof, cryptoImpl = globalThis.crypto) {
  const digest = await cryptoImpl.subtle.digest('SHA-256', te.encode(`mark|${app}|${kind}|${canon(kind, proof)}`));
  return b64u(new Uint8Array(digest));
}

/** A random id made once per install; a code is redeemed for this id. It says nothing about the phone or its owner. */
export function newInstallId(cryptoImpl = globalThis.crypto) {
  return b64u(cryptoImpl.getRandomValues(new Uint8Array(24)));
}

/** The signed payload when `sig` fits `signed` under `publicKey` (Ed25519, raw key, base64url), else null. Never throws.
 *  A browser too old for Ed25519 gives null: that is "no answer", so nothing changes for its user. */
export async function verifySigned(publicKey, signed, sig, cryptoImpl = globalThis.crypto) {
  try {
    if (!publicKey || typeof signed !== 'string' || typeof sig !== 'string') return null;
    const key = await cryptoImpl.subtle.importKey('raw', fromB64u(publicKey), { name: 'Ed25519' }, false, ['verify']);
    if (!(await cryptoImpl.subtle.verify({ name: 'Ed25519' }, key, fromB64u(sig), te.encode(signed)))) return null;
    const p = JSON.parse(signed);
    if (!p || p.v !== 1 || typeof p.app !== 'string' || typeof p.kind !== 'string' || typeof p.mark !== 'string') return null;
    if (p.pro !== true && p.pro !== false) return null;
    if (p.pro && !(Number.isFinite(p.trustUntil) && p.trustUntil > 0)) return null;
    if (!Number.isFinite(p.at)) return null;
    return p;
  } catch {
    return null;
  }
}

/** Where a verified answer stands at `now` (unix seconds): 'on', 'grace' (trust ran out, 14 more days), 'paused',
 *  'off' (a signed no, for NO_HOLD_DAYS after it was signed) or 'as-is' (an older no: wait for a fresh answer). */
export function standing(payload, now) {
  if (payload.pro === false) return now - payload.at <= NO_HOLD_DAYS * DAY ? 'off' : 'as-is';
  if (now <= payload.trustUntil) return 'on';
  if (now <= payload.trustUntil + GRACE_DAYS * DAY) return 'grace';
  return 'paused';
}

/** True when this verdict means "hold Pro back". 'as-is', 'on' and 'grace' never do. */
export const holdsBack = (verdict) => verdict === 'off' || verdict === 'paused';

function pickStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * One checker for one app.
 *   app         the app's id on the server ('followup', 'hearthcamp', ...)
 *   publicKey   PRO_CHECK_PUBLIC_KEY (empty = switched off)
 *   url         PRO_CHECK_URL, the full address of POST /v1/pro/check (empty = switched off)
 *   storageKey  where the last signed answer is kept on this device
 * A claim is { kind: 'play' | 'stripe' | 'code', proof }: what this device's Pro rests on. `proof` may be null
 * when the app knows the kind but cannot show the proof right now (billing did not answer); then nothing is
 * asked, and only a stored yes of that same kind still counts. A null claim means "any stored answer".
 */
export function createProCheck({ app, publicKey = '', url = '', storageKey, storage, fetchImpl, now, cryptoImpl = globalThis.crypto, timeoutMs = 8000 } = {}) {
  const enabled = Boolean(publicKey && url && app && storageKey);
  const clock = now || (() => Math.floor(Date.now() / 1000));

  function read() {
    try {
      const v = JSON.parse(pickStorage(storage).getItem(storageKey) || 'null');
      return v && typeof v === 'object' ? v : null;
    } catch {
      return null;
    }
  }
  function write(rec) {
    try {
      pickStorage(storage).setItem(storageKey, JSON.stringify(rec));
    } catch {
      /* storage full or blocked: the answer is simply asked for again later */
    }
  }

  /** The stored answer, if it verifies and is for this app and this claim. */
  async function stored(claim) {
    const rec = read();
    if (!rec) return { rec: null, payload: null };
    const payload = await verifySigned(publicKey, rec.signed, rec.sig, cryptoImpl);
    if (!payload || payload.app !== app) return { rec, payload: null };
    if (claim && payload.kind !== claim.kind) return { rec, payload: null };
    if (claim && claim.proof) {
      const mark = await proofMark(app, claim.kind, claim.proof, cryptoImpl).catch(() => null);
      if (payload.mark !== mark) return { rec, payload: null };
    }
    return { rec, payload };
  }

  /** Where things stand from what is stored. No network. */
  async function current(claim = null) {
    if (!enabled) return { verdict: 'as-is', payload: null };
    const { rec, payload } = await stored(claim);
    if (!payload) return { verdict: 'as-is', payload: null };
    // A stored "no" only counts for the very purchase the app can show right now. With nothing to show
    // (billing could not be asked), it may be about an older purchase, so it changes nothing.
    if (!(claim && claim.proof) && payload.pro === false) return { verdict: 'as-is', payload: null };
    if (payload.pro === false) {
      // A no lasts NO_HOLD_DAYS from when it was signed AND from when this device stored it, by the device's own
      // clock with no allowance (an allowance would only make a no last longer). A clock that went back past the
      // moment it was stored: the no changes nothing.
      const n = clock();
      const got = Number(rec.askedAt);
      if (Number.isFinite(got) && (n < got || n - got > NO_HOLD_DAYS * DAY)) return { verdict: 'as-is', payload: null };
      const v = standing(payload, n);
      return { verdict: v, payload: v === 'off' ? payload : null };
    }
    // A device clock that was ahead of the server when the answer came in is allowed for, so a slightly wrong
    // clock cannot pause a buyer. The allowance only ever makes the answer last longer, never shorter, and is at
    // most 2 days: askedAt is written by this device and is not signed, so it cannot stretch an old yes for ever.
    const ahead = Number(rec.askedAt) - payload.at;
    const t = clock() - (Number.isFinite(ahead) && ahead > DAY ? Math.min(ahead, MAX_CLOCK_ALLOWANCE_S) : 0);
    return { verdict: standing(payload, t), payload };
  }

  async function askServer(claim) {
    const f = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!f) return null;
    let timer = null;
    try {
      const ctl = typeof AbortController === 'function' ? new AbortController() : null;
      const call = f(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ app, kind: claim.kind, proof: claim.proof }),
        signal: ctl ? ctl.signal : undefined
      });
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => {
          if (ctl) ctl.abort();
          resolve(null);
        }, timeoutMs);
      });
      const res = await Promise.race([call, timeout]);
      if (!res || !res.ok) return null;
      return await res.json().catch(() => null);
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Ask the server when it is time to (or `force`: right after a purchase or a restore). Stores a verified answer.
   *  Returns { asked, payload }: payload is the fresh verified answer for this claim, or null for "no answer". */
  async function refresh(claim, { force = false } = {}) {
    if (!enabled || !claim || !claim.proof) return { asked: false, payload: null };
    const n = clock();
    const { rec, payload: old } = await stored(claim);
    const askedAt = Number(rec && rec.askedAt) || 0;
    const triedAt = Number(rec && rec.triedAt) || 0;
    const state = old ? standing(old, n) : null;
    const due = force || !old || state !== 'on' || n - askedAt >= ASK_EVERY_S || askedAt > n;
    if (!due) return { asked: false, payload: null };
    if (!force && triedAt && n >= triedAt && n - triedAt < RETRY_AFTER_S) return { asked: false, payload: null };
    const body = await askServer(claim);
    const fresh = body ? await verifySigned(publicKey, body.signed, body.sig, cryptoImpl) : null;
    const mark = fresh ? await proofMark(app, claim.kind, claim.proof, cryptoImpl).catch(() => null) : null;
    // An answer signed earlier than the one already stored for this purchase is a played-back old answer (say, a
    // yes from before a refund): it is "no answer", and the newer stored answer stays.
    const newer = !(old && Number.isFinite(old.at) && fresh && fresh.at < old.at);
    if (fresh && newer && fresh.app === app && fresh.kind === claim.kind && fresh.mark === mark) {
      write({ signed: body.signed, sig: body.sig, askedAt: n });
      return { asked: true, payload: fresh };
    }
    write({ ...(rec || {}), triedAt: n }); // no answer: keep whatever was stored, note the try
    return { asked: true, payload: null };
  }

  /**
   * Call when the app starts and each time it comes back to the front.
   * `apply(verdict, payload)` is called once at once with where things stand from the stored answer
   * ('as-is' | 'on' | 'grace' | 'paused' | 'off'), and once more only if a fresh signed YES comes in ('on').
   * A fresh signed no is never applied here; it is the stored answer the next time.
   */
  async function onFront(claim = null, { force = false, apply = null } = {}) {
    if (!enabled) return { verdict: 'as-is', asked: false, fresh: null };
    const cur = await current(claim);
    let verdict = cur.verdict;
    if (apply) apply(verdict, cur.payload);
    const r = await refresh(claim, { force });
    if (r.payload && r.payload.pro === true && verdict !== 'on') {
      verdict = 'on';
      if (apply) apply(verdict, r.payload);
    }
    return { verdict, asked: r.asked, fresh: r.payload };
  }

  /**
   * A code the user has just typed: ask the server now. Resolves to 'yes' (signed yes; the answer is stored),
   * 'no' (signed no; nothing is stored, so an answer kept for another purchase is not lost) or 'none'
   * (no answer: the caller falls back to whatever it did before the check existed).
   */
  async function redeem(claim) {
    if (!enabled || !claim || !claim.proof) return { result: 'none', payload: null };
    const body = await askServer(claim);
    const fresh = body ? await verifySigned(publicKey, body.signed, body.sig, cryptoImpl) : null;
    const mark = fresh ? await proofMark(app, claim.kind, claim.proof, cryptoImpl).catch(() => null) : null;
    if (!fresh || fresh.app !== app || fresh.kind !== claim.kind || fresh.mark !== mark) return { result: 'none', payload: null };
    if (fresh.pro !== true) return { result: 'no', payload: fresh };
    write({ signed: body.signed, sig: body.sig, askedAt: clock() });
    return { result: 'yes', payload: fresh };
  }

  /** Forget the stored answer (used when the user deletes all data). */
  function forget() {
    if (!enabled) return;
    try {
      pickStorage(storage).removeItem(storageKey);
    } catch {
      /* nothing to forget */
    }
  }

  return { enabled, current, refresh, redeem, onFront, forget };
}

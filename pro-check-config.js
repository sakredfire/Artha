// Sakred Artha's two switches for the shared Pro check (server: sakred-os projects/pro-check).
//
// BOTH SHIP EMPTY. While either one is empty the check is switched off: the app asks no server about Pro,
// stores nothing for it, and Pro and the unlock codes work exactly as they did before this file existed.
// Only the owner fills them in, after the server is live (see PRO-CHECK-PROGRESS.md, "Owner's steps").
export const PRO_CHECK_PUBLIC_KEY = ''; // the server's PUBLIC key (never the private one)
export const PRO_CHECK_URL = '';        // full address of POST /v1/pro/check

export const PRO_CHECK_APP = 'artha';
export const PRO_CHECK_STORAGE_KEY = 'ar_procheck_v1';

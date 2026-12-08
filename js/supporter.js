// Longlight Supporter check (studio kit, December 2026).
//
// Asks Longlight's account service whether this player is a Longlight
// Supporter, so the game can show its small thank-you perks. The service
// answers yes or no and nothing else: the game never sees an email address
// or anything about the player. A player signs in once on longlight.games.
//
// The answer is kept on this phone (KEY), so the perks still show offline.
// A yes is kept for 60 days while the player is signed out, because Safari
// may end the sign-in after about a week; a "no" from a signed-in check (a
// cancelled monthly Supporter, say) clears it at once.
//
// Perks are looks only, never a mode or content that is free today, so a
// player who edits the saved answer only gives themselves a cosmetic.
const ME_URL = 'https://account.longlight.games/api/me';
export const SIGN_IN_URL = 'https://longlight.games/account.html';
const KEEP_MS = 60 * 24 * 3600 * 1000; // how long a yes lasts while signed out
const WAIT_MS = 6000;                  // give up on a slow check after this
const AGAIN_MS = 30 * 1000;            // re-check at most this often (on returning to the tab)

export function makeSupporter(KEY) {
  const subs = new Set();
  let yes = read();
  let last = 0;

  function read() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || 'null');
      return !!(v && v.yes === true && typeof v.at === 'number' && Date.now() - v.at < KEEP_MS && v.at <= Date.now() + 60000);
    } catch (e) { return false; }
  }
  function set(now) {
    try {
      if (now) localStorage.setItem(KEY, JSON.stringify({ yes: true, at: Date.now() }));
      else localStorage.removeItem(KEY);
    } catch (e) { /* storage full or blocked: the answer lasts this visit only */ }
    if (now === yes) return;
    yes = now;
    subs.forEach((fn) => { try { fn(yes); } catch (e) { /* one listener's error never stops the others */ } });
  }
  async function check() {
    if (typeof fetch !== 'function') return;
    last = Date.now();
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), WAIT_MS) : 0;
    try {
      const r = await fetch(ME_URL, { credentials: 'include', cache: 'no-store', signal: ctl ? ctl.signal : undefined });
      if (!r.ok) return;
      const d = await r.json();
      if (d && d.signedIn === true) set(d.supporter === true);
      // Signed out: keep a recent yes (see the note at the top).
    } catch (e) {
      // Offline or the service is down: keep what this phone already knows.
    } finally { if (timer) clearTimeout(timer); }
  }
  // Coming back from the sign-in page (another tab) checks again.
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - last > AGAIN_MS) check();
    });
  }
  return {
    /** True when this phone knows the player is a Longlight Supporter. */
    yes: () => yes,
    /** Calls fn(yes) whenever the answer changes. */
    on: (fn) => { subs.add(fn); return () => subs.delete(fn); },
    check,
  };
}

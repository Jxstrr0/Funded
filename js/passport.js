// The Longlight Passport (https://longlight.games/passport), a studio piece.
// The Passport collects a small "stamp" from every Longlight game: its name,
// version and a few headline numbers. This builds Funded's stamp from the
// career record (meta.stats) and keeps it under its own key,
// `funded.passport`, where the bridge page (passport-stamp.html at the repo
// root) can read it when the Passport opens that page in a hidden frame. The
// "Add to Longlight Passport" button on the Career stats card sends the same
// stamp by link instead.
//
// The stamp is not a save: it's rebuilt from the career record every time the
// record is saved. Numbers only. `career_complete` = reached the Funded phase
// (passed Tier 3).
//
// It uses window.LonglightPassport from js/passport-stamp.js (the studio kit,
// copied in unchanged, loaded by a plain <script> before the modules), so it
// does nothing in Node tests or a browser without it.
import { VERSION } from './config.js';

const KEY = 'funded.passport';
let last = '';

const kit = () => (typeof window !== 'undefined' && window.LonglightPassport) || null;
const whole = (v) => (Number.isFinite(+v) && +v > 0 ? Math.floor(+v) : 0);

/** The stamp for the career record as it stands, or null before the first day closes. */
export function makeStamp(meta) {
  const P = kit();
  const st = meta && meta.stats;
  if (!P || !st || !(whole(st.days) || whole(st.careers))) return null;
  const passed = whole(st.passed?.tier1) + whole(st.passed?.tier2) + whole(st.passed?.tier3);
  const top = { tier1: 1, tier2: 2, tier3: 3 }[st.topTier] || 0;
  const funded = whole(st.passed?.tier3) > 0;
  const stats = [{ id: 'days', label: 'Days traded', value: whole(st.days) }];
  const more = [
    ['evals_passed', 'Evals passed', passed],
    ['top_tier', 'Highest tier', top],
    ['green_days', 'Green days', st.greenDays],
    ['best_day', 'Best day', st.bestDay && Math.round(st.bestDay.pnl), '$'],
    ['payouts', 'Funded payouts', st.payouts],
  ];
  for (const [id, label, v, unit] of more) if (whole(v)) stats.push(unit ? { id, label, value: whole(v), unit } : { id, label, value: whole(v) });
  const headline = funded ? 'Funded trader' : top ? `Reached Tier ${top}` : 'Training';
  return P.make({ game: 'funded', ver: VERSION, headline, stats: stats.slice(0, 6), flags: funded ? ['career_complete'] : [] });
}

/** Keep the stamp for the bridge page, writing only when it changed. Never throws. */
export function syncStamp(meta) {
  try {
    const s = makeStamp(meta);
    if (!s) return;
    const j = JSON.stringify(s);
    if (j !== last && kit().save(KEY, s)) last = j;
  } catch { /* play on */ }
}

/** Can this browser open the Passport? */
export const passportSupported = () => !!(kit() && kit().supported());

/** The button: open the Passport with the stamp, straight from the tap. Returns false when there's nothing to send. */
export function openStamp(meta, onFail) {
  const s = makeStamp(meta);
  if (!s) return false;
  syncStamp(meta);
  kit().open(s).catch(() => onFail && onFail());
  return true;
}

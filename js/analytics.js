// Anonymous play counts (0.14.0.0, Kelbo, 11 December 2026: see how the game
// is really played). Copied from Prairie Engine Works (src/app/analytics.js).
//
// Short notes go to PostHog, the studio's analytics service (stored in the
// United States), in its cookieless mode: nothing is stored on the phone for
// it, no id is made here, and PostHog throws the IP address away and tells
// visits apart with a code that changes every day. There is no SDK: each batch
// of notes is one small POST this file builds itself, so what leaves the phone
// is exactly what is written here. No screen recordings, no autocapture.
//
// What a note may carry: its name, the game version, seconds played, the kind
// of device, and a few plain facts about what just happened (the tier, the
// day, green or red). clean() lets through numbers, true or false and short
// plain words only. Never a save, a backup or cloud code, or anything typed.
//
// Off on itch.io, off on any address but funded.longlight.games (a local copy,
// a preview), and off when the player switches it off in Settings, Help and
// about, Play counts. That choice lives in funded.analytics on this phone
// ("off" only; nothing is stored while it is on). Like funded.cloud it is not
// a save key: never in a backup code or a cloud copy.
//
// The privacy page (https://longlight.games/privacy.html) says all of this in
// plain words: keep the two in step.

const TOKEN = 'phc_pu8YscfDveLzvjrL9YFFZUVsnMKpKj5unJZwBQKvpbAP'; // PostHog's public project token: it can only send notes, never read them
const URL_IN = 'https://us.i.posthog.com/i/v0/e/';
export const LIVE_HOST = 'funded.longlight.games';
export const AN_KEY = 'funded.analytics';
const WAIT_MS = 1500; // notes go out together 1.5 s after the first
const MAX = 400;      // at most 400 a visit, so a loop can't flood the free plan

const ITCH = /(^|\.)(itch\.zone|itch\.io|hwcdn\.net)$/;
export const onItch = (host) => ITCH.test(String(host || ''));

/** Only plain facts leave: a finite number, true or false, or a short word of letters, digits, spaces and . : + - _ */
export function clean(p) {
  const o = {};
  if (!p || typeof p !== 'object') return o;
  for (const k of Object.keys(p)) {
    const v = p[k];
    if (!/^[a-z_]{1,24}$/.test(k)) continue;
    if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) o[k] = v;
    else if (typeof v === 'string' && /^[\w .:+-]{1,40}$/.test(v)) o[k] = v;
  }
  return o;
}

export const goodName = (name) => typeof name === 'string' && /^\$?[a-z_]{1,32}$/.test(name);

/** Sent only from the live address, never on itch, never once switched off. */
export const countsOn = (host, pref) => host === LIVE_HOST && !onItch(host) && pref !== 'off';

/** An address with everything after the path cut off, so nothing in a query or a # can ride along. */
function bare(u) {
  try { const x = new URL(u); return x.origin + x.pathname; } catch { return ''; }
}

export function makeAnalytics(version) {
  const q = [];
  const t0 = Date.now();
  let sent = 0;
  let timer = 0;
  let base = null;
  let offNow = false; // switched off this visit, even where storage is blocked
  const host = () => (typeof location === 'undefined' ? '' : location.hostname);

  function pref() {
    if (offNow) return 'off';
    try { return localStorage.getItem(AN_KEY) === 'off' ? 'off' : 'on'; } catch { return 'on'; }
  }
  const on = () => countsOn(host(), pref());

  /** The facts every note shares, worked out once: where the game is, the kind of device, how it was reached. */
  function facts() {
    if (base) return base;
    const ua = navigator.userAgent || '';
    const ref = bare(document.referrer);
    let tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { /* no time zone */ }
    let pwa = false;
    try { pwa = !!(window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; } catch { /* not known */ }
    base = {
      distinct_id: '$posthog_cookieless', $cookieless_mode: true, $process_person_profile: false, $lib: 'longlight-lite', token: TOKEN,
      $host: location.host, $pathname: location.pathname, $current_url: location.origin + location.pathname,
      $raw_user_agent: ua, $timezone: tz, $browser_language: navigator.language || '', // PostHog needs the browser's own description to make the daily code, then drops it
      $device_type: /iPad|Tablet/i.test(ua) ? 'Tablet' : /Mobi|iPhone|iPod|Android/i.test(ua) ? 'Mobile' : 'Desktop',
      $os: /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'Chrome OS' : /Mac OS X/.test(ua) ? 'Mac OS X' : /Linux/.test(ua) ? 'Linux' : '',
      $browser: /Edg\//.test(ua) ? 'Microsoft Edge' : /Firefox\/|FxiOS/.test(ua) ? 'Firefox' : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '',
      $screen_width: screen.width, $screen_height: screen.height, $viewport_width: innerWidth, $viewport_height: innerHeight,
      $referrer: ref || '$direct', $referring_domain: ref ? new URL(ref).hostname : '$direct',
      site: LIVE_HOST, version, pwa,
    };
    return base;
  }

  function send(beacon = false) {
    clearTimeout(timer);
    timer = 0;
    if (!q.length) return;
    const body = JSON.stringify({ api_key: TOKEN, batch: q.splice(0), sent_at: new Date().toISOString() });
    try {
      if (beacon && navigator.sendBeacon) { navigator.sendBeacon(URL_IN, new Blob([body], { type: 'text/plain' })); return; } // the page is going away: a beacon outlives it
      fetch(URL_IN, { method: 'POST', body, headers: { 'Content-Type': 'text/plain' }, keepalive: true, credentials: 'omit' }).catch(() => {});
    } catch { /* offline or blocked: the notes are dropped, never kept */ }
  }

  /** Queue a note; it goes out a moment later with any others. */
  function track(name, props) {
    try {
      if (!on() || sent >= MAX || !goodName(name)) return;
      sent++;
      const p = Object.assign(clean(props), facts());
      p.played_s = Math.round((Date.now() - t0) / 1000);
      q.push({ event: name, properties: p, timestamp: new Date().toISOString() });
      if (!timer) timer = setTimeout(send, WAIT_MS);
    } catch { /* never let a note get in the way of the game */ }
  }

  /** The Settings switch: On is the default; Off is remembered on this phone, and what is waiting is dropped. */
  function set(want) {
    if (onItch(host())) return;
    offNow = !want;
    try {
      if (want) localStorage.removeItem(AN_KEY);
      else { q.length = 0; clearTimeout(timer); timer = 0; localStorage.setItem(AN_KEY, 'off'); }
    } catch { /* storage blocked: the choice lasts this visit only */ }
  }

  /** Listeners and the first note. Called once at boot; where() names the screen a Support link was tapped on. */
  function start(where = () => 'card') {
    document.addEventListener('click', (e) => { // the Support Longlight links
      const a = e.target.closest?.('a[href^="https://longlight.games/support"]');
      if (a) track('support_tapped', { from: where() });
    }, true);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') send(true); }); // a phone often never says goodbye
    window.addEventListener('pagehide', () => { track('$pageleave'); send(true); });
    track('$pageview', {});
  }

  return { track, set, start, pref, itch: () => onItch(host()) };
}

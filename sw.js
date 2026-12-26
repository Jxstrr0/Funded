// Offline play. The page registers this as sw.js?v=<VERSION> (js/main.js), so
// every release installs a fresh copy and clears the old one.
//
// - The game's code (the page, scripts, styles) comes from the network first,
//   so an update shows up straight away, with the saved copy as the fallback
//   when there's no signal. That is decided once per page load (openPage), so
//   a page never runs half on one release and half on another.
// - Art, sound and fonts come from the saved copy first, and are saved the
//   first time they load.
// - CORE is saved at install: everything a first career at Tier 1 needs. If a
//   script can't be saved the install fails, and the release already on the
//   phone stays until a later try works. The
//   Tier 2 and Tier 3 desks are saved when a career reaches them (the page
//   sends a 'warm' list) or the first time they're shown.
//
// Adding a file the game needs at Tier 1? Add it to CORE as well
// (tests/sw.test.js checks every file listed here exists, and that every
// script in js/ is listed).

const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE = `funded-${VERSION}`;
const SOUNDS = 'funded-sounds'; // sound files, kept from one release to the next: a changed sound needs a new file name
const CODE_TIMEOUT_MS = 4000; // a weak signal falls back to the saved copy after this

const CORE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'favicon.ico',
  'css/style.css',
  'js/main.js', 'js/config.js', 'js/engine.js', 'js/rules.js', 'js/ui.js', 'js/chart.js',
  'js/audio.js', 'js/fx.js', 'js/clicker.js', 'js/edges.js', 'js/meta.js', 'js/save.js',
  'js/tutorial.js', 'js/options.js', 'js/daily.js', 'js/passport.js', 'js/passport-stamp.js',
  'js/savecode.js', 'js/cloud.js', 'js/supporter.js', 'js/analytics.js',
  'assets/fonts/oxanium-latin.woff2', 'assets/fonts/b612-latin-400.woff2', 'assets/fonts/b612-latin-700.woff2',
  'assets/icons/favicon-32.png', 'assets/icons/apple-touch-icon.png',
  'assets/icons/icon-192.png', 'assets/icons/icon-512.png',
  'assets/wide.jpg', 'assets/intro.mp4',
  'assets/desk.jpg', 'assets/desk-am.jpg', 'assets/desk-pm.jpg',
  'assets/desk-rain.jpg', 'assets/desk-funded.jpg', 'assets/desk-fired.jpg',
  'assets/pointer.svg', 'assets/rain-streaks.svg',
  'assets/mouse/tier1-mouse.webp', 'assets/mouse/tier1-plate.webp',
  'assets/mouse/tier1-mouse-am.webp', 'assets/mouse/tier1-plate-am.webp',
  'assets/mouse/tier1-mouse-pm.webp', 'assets/mouse/tier1-plate-pm.webp',
  'assets/mouse/tier1-mouse-rain.webp', 'assets/mouse/tier1-plate-rain.webp',
  'assets/cards/coffee.webp', 'assets/cards/hotHand.webp', 'assets/cards/rainmaker.webp',
  'assets/cards/rewind.webp', 'assets/cards/riskFriend.webp', 'assets/cards/shortWeek.webp',
  'assets/cards/stopDiscipline.webp', 'assets/cards/tapeReader.webp',
  'assets/cards/thetaShield.webp', 'assets/cards/whisper.webp',
  'assets/props/tier1/coffee.webp', 'assets/props/tier1/hotHand.webp',
  'assets/props/tier1/rainmaker.webp', 'assets/props/tier1/rewind.webp',
  'assets/props/tier1/riskFriend.webp', 'assets/props/tier1/shortWeek.webp',
  'assets/props/tier1/stopDiscipline.webp', 'assets/props/tier1/tapeReader.webp',
  'assets/props/tier1/thetaShield.webp', 'assets/props/tier1/whisper.webp',
  'assets/cards/insurance.webp', 'assets/cards/bellClerk.webp', 'assets/cards/ironStomach.webp', 'assets/cards/biggerBook.webp', 'assets/cards/deepPockets.webp', 'assets/cards/leverageLoan.webp',
  'assets/props/tier1/insurance.webp', 'assets/props/tier1/bellClerk.webp', 'assets/props/tier1/ironStomach.webp', 'assets/props/tier1/biggerBook.webp', 'assets/props/tier1/deepPockets.webp', 'assets/props/tier1/leverageLoan.webp',
  'assets/props/tier1/supporterMug.webp', 'assets/props/tier1/supporterCoffee.webp', 'assets/props/tier1/supporterPlaque.webp',
  'assets/audio/buy.mp3', 'assets/audio/sell.mp3', 'assets/audio/flatten.mp3',
  'assets/audio/denied.mp3', 'assets/audio/news.mp3', 'assets/audio/tick.mp3',
  'assets/audio/bell.mp3', 'assets/audio/fired.mp3', 'assets/audio/pass.mp3',
  'assets/audio/mulligan.mp3', 'assets/audio/rep.mp3', 'assets/audio/deal.mp3',
  'assets/audio/pick.mp3', 'assets/audio/rare.mp3', 'assets/audio/reroll.mp3',
  'assets/audio/stamp.mp3', 'assets/audio/purchase.mp3', 'assets/audio/music.mp3',
  'assets/audio/ambience.mp3', 'assets/audio/day-music.mp3', 'assets/audio/rain.mp3',
];

const isSound = (url) => url.pathname.endsWith('.mp3');
const cacheFor = (url) => caches.open(isSound(url) ? SOUNDS : CACHE);

/** Save each URL that isn't saved yet. A missing file is skipped, never fatal. */
async function store(urls) {
  await Promise.allSettled(urls.map(async (u) => {
    const url = new URL(u, self.registration.scope);
    if (url.origin !== self.location.origin) return;
    const cache = await cacheFor(url);
    if (await cache.match(url)) return;
    // A sound an older release saved is moved over, not downloaded again.
    const res = (isSound(url) && await caches.match(url)) || await fetch(url);
    if (res.ok && res.status === 200) await cache.put(url, res);
  }));
}

/** Save the page and its scripts, all of them or none: half a release can't start offline. */
async function storeCode(urls) {
  const cache = await caches.open(CACHE);
  try {
    await Promise.all(urls.map(async (u) => {
      const res = await fetch(new URL(u, self.registration.scope), { cache: 'no-cache' });
      if (res.status !== 200) throw new Error(`${u}: ${res.status}`);
      await cache.put(new URL(u, self.registration.scope), res);
    }));
  } catch (err) {
    await caches.delete(CACHE);
    throw err;
  }
}

const isCodePath = (path) => /\.(html|js|css|webmanifest)$/.test(path) || path.endsWith('/');

self.addEventListener('install', (e) => {
  e.waitUntil(storeCode(CORE.filter(isCodePath)).then(() => store(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('funded-') && k !== CACHE && k !== SOUNDS) await caches.delete(k);
    const keep = CORE.map((u) => new URL(u, self.registration.scope).href);
    const sounds = await caches.open(SOUNDS);
    for (const r of await sounds.keys()) if (!keep.includes(r.url)) await sounds.delete(r); // sounds the game dropped
    await self.clients.claim(); // the open page uses it straight away (code still comes from the network first)
  })());
});

self.addEventListener('message', (e) => {
  const urls = e.data && Array.isArray(e.data.warm) ? e.data.warm.filter((u) => typeof u === 'string') : [];
  if (urls.length) e.waitUntil(store(urls.slice(0, 80)));
});

const isCode = (req, url) => req.mode === 'navigate' || isCodePath(url.pathname);
/** The game's own page. Any other page here (the Passport's bridge) must not be saved in its place. */
const isGamePage = (req, url) => req.mode === 'navigate' && ['./', 'index.html'].some((u) => new URL(u, self.registration.scope).pathname === url.pathname);

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.endsWith('/sw.js')) return;
  if (req.headers.has('range')) { e.respondWith(ranged(req, url)); return; }
  if (isGamePage(req, url)) { e.respondWith(openPage(req, e.resultingClientId)); return; }
  e.respondWith(isCode(req, url) ? codeFirst(req, url, loads.get(e.clientId)) : savedFirst(req, url));
});

// How each open page was loaded, by client id: 'saved' (from the saved copy), 'same' (from the network, and it
// is the release saved here) or 'newer' (from the network, another release). Its scripts follow it.
const loads = new Map();

/** The release the network has now, read from its js/config.js. */
async function releaseOut() {
  const res = await fetch(new URL('js/config.js', self.registration.scope));
  if (!res.ok) throw new Error(`config ${res.status}`);
  return /VERSION = '([\d.]+)'/.exec(await res.text())?.[1];
}

/** The game's page: from the network, or the whole game from the saved copy if that fails or stalls. */
async function openPage(req, id) {
  const cache = await caches.open(CACHE);
  const key = new URL('./', self.registration.scope);
  const saved = await cache.match(key);
  const how = (h) => { loads.set(id, h); if (loads.size > 20) loads.delete(loads.keys().next().value); };
  if (!saved) { how('newer'); return fetch(req); }
  const net = Promise.all([fetch(req), releaseOut()]);
  const got = await Promise.race([net, new Promise((ok) => setTimeout(ok, CODE_TIMEOUT_MS))]).catch(() => null);
  if (!got) { how('saved'); return saved; }
  const [res, release] = got;
  const same = release === VERSION;
  how(same ? 'same' : 'newer');
  if (same && res.ok && res.status === 200 && res.type === 'basic') cache.put(key, res.clone());
  return res;
}

/** Scripts and styles: network first, the saved copy if it fails or stalls, unless the page is on another release. */
async function codeFirst(req, url, how) {
  if (how === 'newer') return fetch(req);
  const cache = await caches.open(CACHE);
  const saved = cache.match(url);
  if (how === 'saved') return (await saved) || fetch(req);
  const net = fetch(req).then((res) => {
    if (how === 'same' && res.ok && res.status === 200 && res.type === 'basic') cache.put(url, res.clone());
    return res;
  });
  net.catch(() => {}); // handled below; this only quiets a late failure
  const timeout = new Promise((ok) => setTimeout(ok, CODE_TIMEOUT_MS));
  try {
    const first = await Promise.race([net, timeout.then(() => saved)]);
    if (first) return first;
    return await net; // nothing saved yet: keep waiting for the network
  } catch {
    return (await saved) || Response.error();
  }
}

/** Art, sound, fonts: the saved copy first, else fetch and save it. */
async function savedFirst(req, url) {
  const cache = await cacheFor(url);
  const hit = await cache.match(url, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.status === 200 && res.type === 'basic') cache.put(url, res.clone());
  return res;
}

/** Video asks for byte ranges (Safari always does): answer from the saved copy. */
async function ranged(req, url) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(url, { ignoreSearch: true });
  if (!hit) return fetch(req);
  const buf = await hit.arrayBuffer();
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
  let start = m && m[1] ? +m[1] : 0;
  let end = m && m[2] ? +m[2] : buf.byteLength - 1;
  if (m && !m[1] && m[2]) { start = Math.max(0, buf.byteLength - +m[2]); end = buf.byteLength - 1; } // bytes=-N: the last N
  end = Math.min(end, buf.byteLength - 1);
  if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${buf.byteLength}` } });
  return new Response(buf.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': hit.headers.get('Content-Type') || 'application/octet-stream',
      'Content-Range': `bytes ${start}-${end}/${buf.byteLength}`,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
    },
  });
}

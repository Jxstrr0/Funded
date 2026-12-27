import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const src = readFileSync(new URL('sw.js', root), 'utf8');
const core = JSON.parse('[' + src.match(/const CORE = \[([\s\S]*?)\];/)[1].replace(/'/g, '"').replace(/,\s*$/, '') + ']');

test('offline: every CORE file exists', () => {
  for (const f of core) if (f !== './') assert.ok(existsSync(new URL(f, root)), `sw.js CORE lists a missing file: ${f}`);
});

test('offline: every script in js/ is in CORE', () => {
  for (const f of readdirSync(new URL('js/', root))) if (f.endsWith('.js')) assert.ok(core.includes(`js/${f}`), `add js/${f} to CORE in sw.js`);
});

test('offline: every audio file is in CORE', () => {
  for (const f of readdirSync(new URL('assets/audio/', root))) if (f.endsWith('.mp3')) assert.ok(core.includes(`assets/audio/${f}`), `add assets/audio/${f} to CORE in sw.js`);
});

test('first load: index.html modulepreloads every script in js/', () => {
  const html = readFileSync(new URL('index.html', root), 'utf8');
  // A classic script (the Longlight Passport kit, js/passport-stamp.js) is loaded by its own <script src> instead.
  for (const f of readdirSync(new URL('js/', root))) if (f.endsWith('.js')) assert.ok(html.includes(`<link rel="modulepreload" href="js/${f}">`) || html.includes(`<script src="js/${f}"></script>`), `add a modulepreload for js/${f} to index.html`);
});

// ---------- how the worker behaves, with a pretend cache and network ----------

import vm from 'node:vm';

const BASE = 'https://game.test/';
/** Run sw.js with everything pretend. `net` answers a path with text, or throws for no signal. */
function worker(net, { version = '1.0.0.0', stall = 5 } = {}) {
  const on = {};
  const stores = new Map();
  const abs = (k) => new URL(typeof k === 'string' ? k : k.url ?? k.href, BASE).href;
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return { match: async (k) => m.get(abs(k))?.clone(), put: async (k, r) => void m.set(abs(k), r), keys: async () => [...m.keys()].map((url) => ({ url })), delete: async (k) => m.delete(abs(k)) };
  };
  const caches = {
    open, keys: async () => [...stores.keys()], delete: async (k) => stores.delete(k),
    match: async (k) => { for (const m of stores.values()) if (m.has(abs(k))) return m.get(abs(k)).clone(); return undefined; },
  };
  const fetch = async (r) => {
    const url = new URL(typeof r === 'string' ? r : r.url ?? r.href, BASE);
    const res = new Response(await net(url.pathname), { status: 200 });
    Object.defineProperty(res, 'type', { value: 'basic' });
    return res;
  };
  const self = {
    location: { href: `${BASE}sw.js?v=${version}`, origin: 'https://game.test' }, registration: { scope: BASE },
    addEventListener: (t, f) => { on[t] = f; }, skipWaiting: async () => {}, clients: { claim: async () => {} },
  };
  vm.runInNewContext(src, { self, caches, fetch, URL, Response, Map, Promise, Set, setTimeout: (f) => setTimeout(f, stall), console });
  const wait = (type) => { let p; on[type]({ waitUntil: (x) => { p = x; } }); return p; };
  const ask = async (path, { page = false, id = 'tab' } = {}) => {
    let p;
    on.fetch({ request: { method: 'GET', url: BASE + path, mode: page ? 'navigate' : 'cors', headers: new Headers() }, clientId: page ? '' : id, resultingClientId: page ? id : '', respondWith: (x) => { p = x; } });
    return (await p).text();
  };
  return { install: () => wait('install'), activate: () => wait('activate'), ask, stores };
}
const release = (v) => (path) => (path === '/js/config.js' ? `VERSION = '${v}'` : `${v} ${path}`);
const gone = () => { throw new TypeError('no signal'); };

test('offline: a page from a newer release never gets a script from the saved one (1.4)', async () => {
  let net = release('1.0.0.0');
  const w = worker((p) => net(p));
  await w.install();
  // The page comes from the new release, then the signal drops.
  net = release('2.0.0.0');
  assert.equal(await w.ask('', { page: true, id: 'a' }), '2.0.0.0 /');
  assert.equal(await w.ask('js/main.js', { id: 'a' }), '2.0.0.0 /js/main.js');
  net = gone;
  await assert.rejects(w.ask('js/rules.js', { id: 'a' }));
  // Opened again with no signal: the old release, whole.
  assert.equal(await w.ask('', { page: true, id: 'b' }), '1.0.0.0 /');
  for (const f of ['js/main.js', 'js/rules.js']) assert.equal(await w.ask(f, { id: 'b' }), `1.0.0.0 /${f}`);
});

test('offline: a page from the saved copy gets its scripts there too, even if the signal is back (1.4)', async () => {
  let net = release('1.0.0.0');
  const w = worker((p) => net(p));
  await w.install();
  net = gone;
  assert.equal(await w.ask('', { page: true }), '1.0.0.0 /');
  net = release('2.0.0.0');
  assert.equal(await w.ask('js/rules.js'), '1.0.0.0 /js/rules.js');
});

test('offline: the same release still falls back script by script', async () => {
  let net = release('1.0.0.0');
  const w = worker((p) => net(p));
  await w.install();
  await w.ask('', { page: true });
  net = gone;
  assert.equal(await w.ask('js/rules.js'), '1.0.0.0 /js/rules.js');
});

test('offline: an install that can\'t save every script fails and leaves nothing behind (1.9)', async () => {
  const w = worker((p) => (p === '/js/rules.js' ? gone() : p));
  await assert.rejects(w.install());
  assert.equal(w.stores.has('funded-1.0.0.0'), false);
  // A picture that can't be saved is only skipped.
  const art = worker((p) => (p === '/assets/desk.jpg' ? gone() : p));
  await art.install();
  assert.ok(art.stores.get('funded-1.0.0.0').has(`${BASE}js/rules.js`));
});

test('offline: the Passport\'s bridge page isn\'t saved over the start page (1.10)', async () => {
  let net = release('1.0.0.0');
  const w = worker((p) => net(p));
  await w.install();
  assert.equal(await w.ask('passport-stamp.html', { page: true, id: 'frame' }), '1.0.0.0 /passport-stamp.html');
  net = gone;
  assert.equal(await w.ask('', { page: true }), '1.0.0.0 /');
});

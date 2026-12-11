// Anonymous play counts (js/analytics.js): only plain facts leave, the notes
// go only from the live address (never itch, never once switched off), and the
// player's choice is never part of a save or a backup code.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clean, goodName, countsOn, onItch, makeAnalytics, AN_KEY, LIVE_HOST } from '../js/analytics.js';
import { makeCode } from '../js/savecode.js';
import { defaultMeta } from '../js/meta.js';

test('clean lets through only short plain facts', () => {
  const out = clean({
    tier: 'tier1', day: 3, green: true, load_s: 1.4,
    bad_num: NaN, inf: Infinity, markup: '<b>hi</b>', long: 'x'.repeat(41), obj: { a: 1 }, arr: [1], nil: null,
    BadKey: 1, 'with-dash': 1, toolongkeyname_abcdefghijklm: 1, $sneaky: 1,
  });
  assert.deepEqual(out, { tier: 'tier1', day: 3, green: true, load_s: 1.4 });
  assert.deepEqual(clean(null), {});
  assert.deepEqual(clean('text'), {});
});

test('event names are short lower-case words, PostHog\'s own may start with $', () => {
  for (const ok of ['$pageview', '$pageleave', 'game_ready', 'day_closed']) assert.ok(goodName(ok), ok);
  for (const bad of ['', 'Game', 'day-closed', 'x'.repeat(33), '$$x', 'a b', 7, null]) assert.ok(!goodName(bad), String(bad));
});

test('on only at the live address, never on itch, never when switched off', () => {
  assert.equal(countsOn(LIVE_HOST, 'on'), true);
  assert.equal(countsOn(LIVE_HOST, 'off'), false);
  for (const h of ['localhost', '127.0.0.1', 'jxstrr0.github.io', 'preview.funded.longlight.games', 'longlight.games', 'html-classic.itch.zone', 'kelbo.itch.io', '']) {
    assert.equal(countsOn(h, 'on'), false, h);
  }
  assert.ok(onItch('html-classic.itch.zone') && onItch('kelbo.itch.io') && onItch('v6p9d9t4.ssl.hwcdn.net'));
  assert.ok(!onItch(LIVE_HOST) && !onItch('notitch.io.example.com'));
});

/** A pretend browser at `host`, recording what would be sent. */
function browser(host) {
  const store = new Map();
  const sent = [];
  const listeners = {};
  const g = {
    location: { hostname: host, host, pathname: '/', origin: `https://${host}` },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1', language: 'en-CA' },
    document: { referrer: 'https://longlight.games/game-funded.html?ref=abc#top', visibilityState: 'visible', addEventListener: (t, fn) => { listeners[t] = fn; } },
    window: { addEventListener: (t, fn) => { listeners[t] = fn; }, matchMedia: () => ({ matches: false }) },
    screen: { width: 390, height: 844 }, innerWidth: 390, innerHeight: 760,
    matchMedia: () => ({ matches: false }),
    fetch: (url, opts) => { sent.push({ url, opts, body: JSON.parse(opts.body) }); return Promise.resolve(); },
  };
  const old = {};
  for (const [k, v] of Object.entries(g)) {
    old[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }
  const restore = () => {
    for (const k of Object.keys(g)) {
      if (old[k]) Object.defineProperty(globalThis, k, old[k]);
      else delete globalThis[k];
    }
  };
  return { store, sent, listeners, restore };
}

test('at the live address a batch goes out 1.5 s later, cookieless, with plain facts only', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const b = browser(LIVE_HOST);
  try {
    const an = makeAnalytics('9.9.9.9');
    an.start(() => 'title');
    an.track('game_ready', { load_s: 1.2, name: '<script>' });
    assert.equal(b.sent.length, 0);
    mock.timers.tick(1500);
    assert.equal(b.sent.length, 1);
    const { url, opts, body } = b.sent[0];
    assert.equal(url, 'https://us.i.posthog.com/i/v0/e/');
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.keepalive, true);
    assert.equal(opts.headers['Content-Type'], 'text/plain');
    assert.equal(body.api_key, 'phc_pu8YscfDveLzvjrL9YFFZUVsnMKpKj5unJZwBQKvpbAP');
    assert.deepEqual(body.batch.map((e) => e.event), ['$pageview', 'game_ready']);
    const p = body.batch[1].properties;
    assert.equal(p.distinct_id, '$posthog_cookieless');
    assert.equal(p.$cookieless_mode, true);
    assert.equal(p.$process_person_profile, false);
    assert.equal(p.$lib, 'longlight-lite');
    assert.equal(p.site, LIVE_HOST);
    assert.equal(p.version, '9.9.9.9');
    assert.equal(p.load_s, 1.2);
    assert.equal(p.name, undefined);
    assert.equal(p.$referrer, 'https://longlight.games/game-funded.html');
    assert.equal(p.$referring_domain, 'longlight.games');
    assert.equal(p.$device_type, 'Mobile');
    assert.equal(p.$os, 'iOS');
    assert.equal(typeof p.played_s, 'number');
    assert.equal(b.store.size, 0, 'nothing is stored on the phone while counts are on');
  } finally {
    b.restore();
    mock.timers.reset();
  }
});

test('switching off drops what is waiting, stores "off" and sends nothing more; on again removes the key', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const b = browser(LIVE_HOST);
  try {
    const an = makeAnalytics('1');
    an.track('game_ready', { load_s: 1 });
    an.set(false);
    assert.equal(b.store.get(AN_KEY), 'off');
    assert.equal(an.pref(), 'off');
    an.track('day_closed', { day: 1 });
    mock.timers.tick(5000);
    assert.equal(b.sent.length, 0);
    an.set(true);
    assert.equal(b.store.has(AN_KEY), false);
    an.track('day_closed', { day: 1 });
    mock.timers.tick(1500);
    assert.equal(b.sent.length, 1);
  } finally {
    b.restore();
    mock.timers.reset();
  }
});

test('nothing is sent from a local copy, a preview or itch', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  for (const host of ['localhost', 'jxstrr0.github.io', 'html-classic.itch.zone']) {
    const b = browser(host);
    try {
      const an = makeAnalytics('1');
      an.start();
      an.track('game_ready', { load_s: 1 });
      mock.timers.tick(5000);
      assert.equal(b.sent.length, 0, host);
      if (host.endsWith('itch.zone')) { an.set(false); assert.equal(b.store.size, 0, 'the switch does nothing on itch'); }
    } finally {
      b.restore();
    }
  }
  mock.timers.reset();
});

test('the play counts choice is never part of a save or a backup code', () => {
  const main = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  const saveKeys = main.match(/const SAVE_KEYS = \{[^}]*\}/)[0];
  assert.ok(!saveKeys.includes('analytics'), 'funded.analytics must stay out of SAVE_KEYS');
  const code = makeCode({ run: null, daily: null, meta: defaultMeta() });
  const json = Buffer.from(code.slice(5, code.lastIndexOf('.')), 'base64url').toString('utf8');
  assert.ok(!json.includes('analytics'));
  for (const f of ['../js/savecode.js', '../js/cloud.js', '../js/save.js']) {
    assert.ok(!readFileSync(new URL(f, import.meta.url), 'utf8').includes(AN_KEY), `${f} must not touch ${AN_KEY}`);
  }
});

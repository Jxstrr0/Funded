// Cloud backup never replaces a copy this phone didn't send without asking (1.5), and never puts another
// tab's settings back (1.12). A pretend saves service and storage; nothing leaves the machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Cloud, readCloudState } from '../js/cloud.js';

const KEY = 'funded.cloud';
const CODE = 'K7QF2MXP9WCDHT4R';
const OTHER = 'ABCDEFGHJKMN2345';

function setup() {
  const phone = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }; };
  const online = new Map();
  const net = { down: false, log: [], lose: false };
  globalThis.fetch = async (url, o = {}) => {
    const id = url.split('/').pop();
    const put = o.method === 'PUT';
    net.log.push(put ? 'PUT' : 'GET');
    if (net.down) throw new TypeError('no signal');
    if (put) { online.set(id, JSON.parse(o.body)); if (net.lose) throw new TypeError('answer lost'); return { ok: true, status: 200 }; }
    return online.has(id) ? { ok: true, status: 200, json: async () => structuredClone(online.get(id)) } : { ok: false, status: 404 };
  };
  const device = (store = phone()) => {
    const d = { store, game: 'day 1 t1' };
    d.cloud = new Cloud({ url: 'https://x.test/', key: KEY, backup: () => d.game, fingerprintOf: (t) => t.replace(/ t\d+$/, '') });
    d.use = () => { globalThis.localStorage = store; return d.cloud; };
    d.send = async (leaving = false) => { d.use().soon(); await d.cloud.send(leaving); clearTimeout(d.cloud.timer); };
    return d;
  };
  return { online, net, device, phone };
}

test('an old phone on the same code pauses and shows the other game', async () => {
  const { online, net, device } = setup();
  const a = device(), b = device();
  a.use().state.on = true; a.cloud.store();
  await a.send();
  const code = a.cloud.state.code;
  b.game = online.get(code).code;
  b.use().adopt(code, Date.now());
  b.game = 'day 3 t5';
  await b.send();
  assert.equal(online.get(code).code, 'day 3 t5');

  // The old phone: the same game saved again is not a change; a real change is not sent over the newer copy.
  net.log = [];
  a.game = 'day 1 t9';
  await a.send();
  assert.deepEqual(net.log, []);
  a.game = 'day 2 t9';
  a.cloud.lookedAt = 0;
  await a.send(true);
  assert.deepEqual(net.log, [], 'closing the page: no time to look, so nothing goes');
  await a.send();
  assert.equal(online.get(code).code, 'day 3 t5');
  assert.equal(a.cloud.error, 'newer');
  assert.equal(a.cloud.status(), 'Paused');
  assert.equal(a.cloud.there.backup, 'day 3 t5');

  // "Keep this phone's": now it goes.
  a.cloud.overrule();
  while (a.cloud.sending) await new Promise((r) => setTimeout(r, 1));
  assert.equal(online.get(code).code, 'day 2 t9');
  assert.equal(a.cloud.error, '');
});

test('a look that fails sends nothing, and a lost answer is not taken for another phone', async () => {
  const { online, net, device } = setup();
  const a = device();
  a.use().state.on = true; a.cloud.store();
  await a.send();
  const code = a.cloud.state.code;
  a.game = 'day 2 t1'; net.down = true;
  await a.send();
  assert.equal(a.cloud.error, 'failed');
  net.down = false; net.lose = true;
  await a.send();
  assert.equal(online.get(code).code, 'day 2 t1');
  net.lose = false; a.game = 'day 4 t1';
  await a.send();
  assert.equal(a.cloud.error, '');
  assert.equal(online.get(code).code, 'day 4 t1');
});

test('a tab that is behind does not put the old cloud code back', async () => {
  const { online, device, phone } = setup();
  const store = phone();
  const one = device(store), two = device(store);
  one.use().state.on = true; one.cloud.store();
  await one.send();
  online.set(OTHER, { savedAt: 1, code: 'day 5 t1' });
  two.game = one.game = 'day 5 t1';
  two.use().adopt(OTHER, 1);
  one.game = 'day 6 t1';
  await one.send();
  assert.equal(readCloudState(store.m.get(KEY)).code, OTHER);
  assert.equal(online.get(OTHER).code, 'day 6 t1');
});

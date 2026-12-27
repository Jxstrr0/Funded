// Cloud backup never replaces a copy this phone didn't send without asking (1.5), even one sent in the same
// moment, and never puts another tab's settings back (1.12). A pretend saves service and storage; nothing
// leaves the machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Cloud, readCloudState, fingerprint } from '../js/cloud.js';

const KEY = 'funded.cloud';
const CODE = 'K7QF2MXP9WCDHT4R';
const OTHER = 'ABCDEFGHJKMN2345';

/**
 * The saves Worker's rules for a copy (Kelbo.Website .github/worker/saves.js): every answer carries its
 * `receivedAt`, a PUT whose `over` isn't the copy there gets a 409 and writes nothing, and an identical copy
 * is always accepted. SAVES_SERVICE can name a module that puts the real Worker here instead.
 */
function standIn() {
  const online = new Map();
  let clock = 1000;
  const serve = (id, method, body) => {
    const there = online.get(id);
    if (method !== 'PUT') return there ? [200, there] : [404, {}];
    const { savedAt, code, over } = JSON.parse(body);
    const at = there?.receivedAt ?? 0;
    if (there?.code === code) return [200, { ok: true, receivedAt: at, unchanged: true }];
    if (over !== undefined && over !== at) return [409, { receivedAt: at }];
    online.set(id, { savedAt, receivedAt: ++clock, code });
    return [200, { ok: true, receivedAt: clock }];
  };
  return { online, serve };
}
const service = process.env.SAVES_SERVICE ? (await import(process.env.SAVES_SERVICE)).default : standIn;

function setup() {
  const phone = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }; };
  const { online, serve } = service();
  // before / after: something else that happens while a GET or PUT is on its way (before the service gets it,
  // or before its answer arrives). old: answers from a Worker that says no `receivedAt`.
  const net = { down: false, log: [], sent: [], lose: false, old: false, refuse: false, before: {}, after: {} };
  const meanwhile = async (hooks, method) => {
    const hook = hooks[method];
    if (!hook) return;
    delete hooks[method];
    const mine = globalThis.localStorage;
    await hook();
    globalThis.localStorage = mine;
  };
  globalThis.fetch = async (url, o = {}) => {
    const id = url.split('/').pop();
    const method = o.method === 'PUT' ? 'PUT' : 'GET';
    net.log.push(method);
    if (method === 'PUT') net.sent.push(JSON.parse(o.body));
    if (net.down) throw new TypeError('no signal');
    await meanwhile(net.before, method);
    let [status, data] = net.refuse && method === 'PUT' ? [409, { receivedAt: 1 }] : await serve(id, method, o.body);
    if (method === 'PUT' && net.lose) throw new TypeError('answer lost');
    await meanwhile(net.after, method);
    if (net.old) { data = { ...data }; delete data.receivedAt; }
    return { ok: status < 300, status, json: async () => structuredClone(data) };
  };
  const device = (store = phone()) => {
    const d = { store, game: 'day 1 t1' };
    d.cloud = new Cloud({ url: 'https://x.test/', key: KEY, backup: () => d.game, fingerprintOf: (t) => t.replace(/ t\d+$/, '') });
    d.use = () => { globalThis.localStorage = store; return d.cloud; };
    d.send = async (leaving = false) => { d.use().soon(); await d.cloud.send(leaving); clearTimeout(d.cloud.timer); };
    return d;
  };
  /** A phone with cloud backup on and its first copy up; `second` has restored that copy on another phone. */
  const started = async () => {
    const a = device();
    a.use().state.on = true; a.cloud.store();
    await a.send();
    return { a, code: a.cloud.state.code };
  };
  const second = (code) => {
    const b = device();
    b.game = online.get(code).code;
    b.use().adopt(code, Date.now(), b.game);
    return b;
  };
  return { online, net, device, phone, started, second };
}
const idle = async (cloud) => { while (cloud.sending) await new Promise((r) => setTimeout(r, 1)); };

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

test('a new release that reads the same copy differently does not take it for another phone', async () => {
  const { online, net, device } = setup();
  // The next release: the same storage, the game as it was left, and a career field the last one didn't have.
  const update = (d) => {
    const n = device(d.store);
    n.game = d.game;
    d.use();
    n.cloud = new Cloud({ url: 'https://x.test/', key: KEY, backup: () => n.game, fingerprintOf: (t) => `${t.replace(/ t\d+$/, '')} newField` });
    return n;
  };
  const sends = async (d, game, code) => {
    d.game = game;
    await d.send();
    assert.equal(d.cloud.error, '', game);
    assert.equal(online.get(code).code, game);
  };

  const a = device();
  a.use().state.on = true; a.cloud.store();
  await a.send();
  const code = a.cloud.state.code;
  net.down = true; a.game = 'day 2 t2'; await a.send(); net.down = false; // played on with no signal
  await sends(update(a), 'day 3 t3', code);

  const b = device(); // a phone that restored the copy and hasn't sent one yet
  b.use().adopt(code, 1, online.get(code).code);
  await sends(update(b), 'day 4 t4', code);

  // The answer to a send never came, so only the phone's own note of what it sent can tell.
  net.lose = true; b.cloud = new Cloud({ url: 'https://x.test/', key: KEY, backup: () => b.game, fingerprintOf: (t) => t.replace(/ t\d+$/, '') });
  b.game = 'day 5 t5'; await b.send(); net.lose = false;
  assert.equal(online.get(code).code, 'day 5 t5');
  await sends(update(b), 'day 6 t6', code);

  const old = update(a); // and a copy that really is from another phone still pauses it
  old.game = 'day 4 t9';
  await old.send();
  assert.equal(old.cloud.error, 'newer');
});

test('updating from 0.16.2.0 raises no notice, even when its last copy went up as the page closed', async () => {
  const { online, device, phone } = setup();
  for (const [kept, left] of [['day 2 t2', 'day 2 t2'], ['day 1 t1', 'day 2 t2']]) { // the last answer came, or it didn't
    const store = phone();
    store.setItem(KEY, JSON.stringify({ code: CODE, on: true, last: 1, fp: fingerprint(kept) }));
    online.set(CODE, { savedAt: 2, code: left });
    globalThis.localStorage = store;
    const d = { game: left };
    d.cloud = new Cloud({ url: 'https://x.test/', key: KEY, backup: () => d.game, fingerprintOf: (t) => t.replace(/ t\d+$/, '') });
    d.game = 'day 3 t3';
    d.cloud.soon(); await d.cloud.send(false); clearTimeout(d.cloud.timer);
    assert.equal(d.cloud.error, '', kept);
    assert.equal(online.get(CODE).code, 'day 3 t3');
  }
});

test('two phones in the same moment: the later send is refused, looks again and asks', async () => {
  const { online, net, started, second } = setup();
  const { a, code } = await started();
  assert.equal(net.sent[0].over, 0, 'a new code: there is nothing to replace');
  const b = second(code);
  a.game = 'day 2 t1'; b.game = 'day 3 t1';
  net.log = [];
  net.after.GET = () => b.send(); // the other phone sends between this phone's look and its send
  await a.send();
  assert.equal(online.get(code).code, 'day 3 t1');
  assert.equal(a.cloud.error, 'newer');
  assert.equal(a.cloud.there.backup, 'day 3 t1');
  assert.deepEqual(net.log, ['GET', 'GET', 'PUT', 'PUT', 'GET']);

  // "Keep this phone's" replaces the copy that was shown and no other: here a newer one arrives first.
  b.game = 'day 4 t1';
  net.after.GET = () => b.send();
  a.use().overrule();
  await idle(a.cloud);
  assert.equal(online.get(code).code, 'day 4 t1');
  assert.equal(a.cloud.there.backup, 'day 4 t1');
  a.cloud.overrule();
  await idle(a.cloud);
  clearTimeout(a.cloud.timer);
  assert.equal(online.get(code).code, 'day 2 t1');
  assert.equal(a.cloud.error, '');
});

test('a second tab sending in the same moment is refused once, then goes through quietly', async () => {
  const { online, net, device, started } = setup();
  const { a, code } = await started();
  const two = device(a.store);
  two.game = a.game = 'day 2 t1'; // one phone, one game
  net.log = [];
  net.after.GET = () => two.send();
  a.game = 'day 3 t1';
  await a.send();
  assert.equal(a.cloud.error, '');
  assert.equal(online.get(code).code, 'day 3 t1');
  assert.equal(net.log.filter((m) => m === 'PUT').length, 3, 'the other tab, the refusal, then once more');
});

test('a service that keeps refusing is not asked in a loop, and `over` is never dropped', async () => {
  const { net, started } = setup();
  const { a } = await started();
  a.game = 'day 2 t1';
  net.refuse = true; net.log = []; net.sent = [];
  a.cloud.soon(); await a.cloud.send(false);
  assert.deepEqual(net.log, ['GET', 'PUT', 'GET', 'PUT']);
  assert.ok(net.sent.every((body) => body.over > 0));
  assert.equal(a.cloud.error, 'failed');
  assert.notEqual(a.cloud.timer, undefined, 'and it tries again later');
  clearTimeout(a.cloud.timer);
});

test('closing the page: a copy another phone sent since is left alone', async () => {
  const { online, net, started, second } = setup();
  const { a, code } = await started();
  a.game = 'day 2 t1';
  await a.send(true);
  assert.equal(online.get(code).code, 'day 2 t1', 'alone: it goes');
  const b = second(code);
  b.game = 'day 3 t1';
  await b.send();

  a.game = 'day 4 t1';
  a.use().soon(); net.log = [];
  await a.cloud.send(true); // no look: the send itself says which copy it means
  assert.deepEqual(net.log, ['PUT']);
  assert.equal(online.get(code).code, 'day 3 t1');
  assert.notEqual(a.cloud.timer, undefined, 'only put away, not closed: it looks again later');
  clearTimeout(a.cloud.timer);
  await a.cloud.send(false);
  assert.equal(a.cloud.error, 'newer');
  assert.equal(online.get(code).code, 'day 3 t1');
});

test('closing the page while a send is on its way: the newer game waits its turn', async () => {
  const { online, net, started } = setup();
  const { a, code } = await started();
  a.game = 'day 2 t1';
  net.before.GET = async () => { a.game = 'day 3 t1'; a.cloud.soon(); await a.cloud.send(true); };
  a.cloud.soon(); await a.cloud.send(false);
  assert.notEqual(a.cloud.timer, undefined);
  clearTimeout(a.cloud.timer);
  await a.cloud.send(false);
  assert.equal(online.get(code).code, 'day 3 t1');
  assert.equal(a.cloud.error, '');
});

test('a closing send with no recent look waits, and still goes if the page was only put away', async () => {
  const { net, device } = setup();
  const a = device();
  a.use().state.on = true; a.cloud.store();
  a.cloud.soon(); await a.cloud.send(true);
  assert.deepEqual(net.log, []);
  assert.notEqual(a.cloud.timer, undefined);
  clearTimeout(a.cloud.timer);
});

test('a lost answer, then a closing send that is refused or never arrives: quiet the next time', async () => {
  for (const closing of ['refused', 'never arrives']) {
    const { online, net, device, started } = setup();
    const { a, code } = await started();
    a.game = 'day 2 t1'; net.lose = true;
    await a.send(); // it landed, but the phone never heard
    net.lose = false; net.down = closing === 'never arrives';
    a.game = 'day 3 t1';
    await a.send(true);
    net.down = false;
    assert.equal(online.get(code).code, 'day 2 t1', closing);
    const next = device(a.store); // the game opens again, and is played on
    next.game = 'day 4 t1';
    await next.send();
    assert.equal(next.cloud.error, '', closing);
    assert.equal(online.get(code).code, 'day 4 t1', closing);
  }
});

test('a copy seen online stays known as this phone’s, however many sends are refused after it', async () => {
  const { online, net, device, started } = setup();
  const { a, code } = await started();
  a.game = 'day 2 t1'; net.lose = true;
  await a.send();
  net.lose = false; net.refuse = true; // the service answers looks and takes nothing
  for (let i = 3; i < 15; i++) { a.game = `day ${i} t1`; await a.send(); }
  net.refuse = false;
  const next = device(a.store);
  next.game = 'day 20 t1';
  await next.send();
  assert.equal(next.cloud.error, '');
  assert.equal(online.get(code).code, 'day 20 t1');
  assert.ok(next.cloud.state.tryRaw.length <= 8 * 32);
});

test('a Worker that says no `receivedAt`: sends go without `over`, as before', async () => {
  const { online, net, started } = setup();
  net.old = true;
  const { a, code } = await started();
  net.sent = [];
  a.game = 'day 2 t1';
  await a.send();
  a.game = 'day 3 t1';
  await a.send(true);
  assert.deepEqual(net.sent.map((body) => 'over' in body), [false, false]);
  assert.equal(online.get(code).code, 'day 3 t1');
});

test('backup off sends nothing, and the sent list is read from an old save as it was', async () => {
  const { net, device } = setup();
  const a = device();
  await a.send();
  a.cloud.now(); a.cloud.setOn(false);
  await a.send(true);
  assert.deepEqual(net.log, []);
  const one = fingerprint('day 1 t1'), two = fingerprint('day 2 t2');
  assert.equal(readCloudState(JSON.stringify({ tryRaw: one })).tryRaw, one);
  assert.equal(readCloudState(JSON.stringify({ tryRaw: two + one })).tryRaw, two + one);
});

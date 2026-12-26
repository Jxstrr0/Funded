// A damaged or hand-edited save must never stop the game: tidySave puts it right.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EDGES, MANDATES, PERKS, SESSION, TIERS } from '../js/config.js';
import { newRun, newDay } from '../js/rules.js';
import { loadRun, saveRun, tidySave } from '../js/save.js';
import { defaultMeta, loadMeta, tidyMeta } from '../js/meta.js';

const N_TICKS = SESSION.candles * SESSION.ticksPerCandle;
const DAY_MS = SESSION.realSeconds * 1000;

// A save as the game writes one mid-day.
function honest() {
  const run = newRun(TIERS.tier1, 1234, [PERKS[0].id], { edges: [EDGES[0].id, EDGES[1].id], mandates: [MANDATES[0].id] });
  const day = { ...newDay(run, TIERS.tier1), tick: 40 };
  return { v: 1, run, live: { day, elapsed: 12345.6, revealed: [0, 1], mv: 3 }, sizeIndex: 1, savedAt: 1 };
}
const copy = (x) => JSON.parse(JSON.stringify(x));

test('a save the game wrote comes back unchanged', () => {
  const save = honest();
  assert.deepEqual(tidySave(copy(save)), save);
  const first = { ...copy(save), live: { ...copy(save.live), day: { ...save.live.day, tick: -1 }, elapsed: 0 } };
  assert.deepEqual(tidySave(copy(first)), first); // a day saved before its first tick
  const between = { ...copy(save), live: null };
  assert.deepEqual(tidySave(copy(between)), between); // saved between days
});

test('a save from before edges existed is left without them', () => {
  const old = copy(honest());
  delete old.run.edges;
  delete old.run.mandates;
  assert.equal('edges' in tidySave(old).run, false);
});

test('a day whose clock the game could not have saved restarts from its open', () => {
  for (const tick of [-1e9, -2, 0.5, N_TICKS, 1e15, 1e308, null, 'soon']) {
    const save = copy(honest());
    save.live.day.tick = tick;
    assert.equal(tidySave(save).live, null, `tick ${tick}`);
  }
  for (const elapsed of [-1, DAY_MS + 1, 1e308, null, 'late']) {
    const save = copy(honest());
    save.live.elapsed = elapsed;
    assert.equal(tidySave(save).live, null, `elapsed ${elapsed}`);
  }
  const noDay = copy(honest());
  noDay.live.day = null;
  assert.equal(tidySave(noDay).live, null);
  const noNews = copy(honest());
  noNews.live.revealed = 7;
  assert.equal(tidySave(noNews).live, null);
});

test('edges, mandates and perks the game does not have are dropped, and none is kept twice', () => {
  const save = copy(honest());
  save.run.edges = [EDGES[0].id, 'moneyPrinter', EDGES[0].id, 7, null];
  save.run.mandates = 'all of them';
  save.run.perks = [PERKS[0].id, 'insiderTip'];
  const back = tidySave(save).run;
  assert.deepEqual(back.edges, [EDGES[0].id]);
  assert.deepEqual(back.mandates, []);
  assert.deepEqual(back.perks, [PERKS[0].id]);
  const long = copy(honest());
  long.run.edges = Array.from({ length: 50000 }, () => EDGES[1].id);
  assert.deepEqual(tidySave(long).run.edges, [EDGES[1].id]);
});

test('loadRun tidies what it reads, and refuses what is not a save', () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) };
  try {
    const save = honest();
    saveRun(save.run, save.live, save.sizeIndex, 'funded.test');
    assert.deepEqual(loadRun('funded.test').live, save.live);
    const bad = copy(save);
    bad.live.day.tick = -1e9;
    store.set('funded.test', JSON.stringify(bad));
    assert.equal(loadRun('funded.test').live, null);
    store.set('funded.test', JSON.stringify({ v: 1, run: 'yes' }));
    assert.equal(loadRun('funded.test'), null);
    store.set('funded.test', 'not json');
    assert.equal(loadRun('funded.test'), null);
  } finally {
    delete globalThis.localStorage;
  }
});

test('the career record keeps only perks and mandates the game has', () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) };
  try {
    store.set('funded.meta.v1', JSON.stringify({ rep: 40, owned: [PERKS[0].id, 'insiderTip', PERKS[0].id], mandates: [MANDATES[0].id, 'noRules'] }));
    const meta = loadMeta();
    assert.deepEqual(meta.owned, [PERKS[0].id]);
    assert.deepEqual(meta.mandates, [MANDATES[0].id]);
    assert.equal(meta.rep, 40);
    store.set('funded.meta.v1', JSON.stringify({ rep: 5, owned: 'everything' }));
    assert.deepEqual(loadMeta().owned, []);
  } finally {
    delete globalThis.localStorage;
  }
});

test('a run whose own numbers are not real numbers reads as no run (0.13.0.1)', () => {
  const run = newRun(TIERS.tier1, 7);
  const good = { v: 1, run, live: null, sizeIndex: 1, savedAt: 1 };
  assert.deepEqual(tidySave(copy(good)), good);
  for (const [k, v] of [['day', null], ['day', '<b>2</b>'], ['day', 1.5], ['balance', 'lots'], ['balance', null], ['highEod', '1e999'], ['floor', {}], ['daysCounted', 'x'], ['history', null], ['history', [null]], ['history', [{ pnl: 'x', balance: 1 }]], ['seed', 'x'], ['funded', 'yes'], ['funded', { week: 'x', paid: 0 }]]) {
    const bent = copy(good);
    bent.run[k] = v;
    assert.equal(tidySave(bent), null, `${k} = ${JSON.stringify(v)}`);
  }
  // a day in progress with a number that is not one restarts from its open; the run stays
  const day = { ...newDay(run, TIERS.tier1), tick: 3 };
  const live = { v: 1, run, live: { day: { ...day, realized: 'x' }, elapsed: 1000, revealed: [] }, sizeIndex: 'big', savedAt: 1 };
  const out = tidySave(copy(live));
  assert.equal(out.live, null);
  assert.equal('sizeIndex' in out, false);
  assert.deepEqual(out.run, run);
});

test('a bent Daily result never reaches the title', () => {
  const good = { n: 37, tier: 'tier1', pnl: 120, fired: false, rule: '', par: 250, trades: [1, -1] };
  const bent = { toString: 1 };
  const m = tidyMeta({ ...defaultMeta(), rep: 10, daily: {
    '2026-12-20': good, '2026-12-21': { ...good, pnl: bent }, '2026-12-22': { ...good, tier: 'constructor' },
    '2026-13-45': good, today: good, '2026-12-19': null, '2026-12-18': { ...good, par: '250' },
    '2026-12-17': { ...good, rule: bent, trades: 'x', fired: 'yes' },
  } });
  assert.deepEqual(Object.keys(m.daily), ['2026-12-20', '2026-12-17']);
  assert.deepEqual(m.daily['2026-12-20'], good); // one the game wrote comes back unchanged
  assert.deepEqual(m.daily['2026-12-17'], { ...good, rule: '', trades: [], fired: false });
  assert.equal(tidyMeta({ ...defaultMeta(), rep: -5 }).rep, 0);
});

test('a run on a tier the game does not have, or a Daily without its numbers, reads as no run', () => {
  for (const tier of ['constructor', '__proto__', 'toString', 'tier9']) {
    const save = copy(honest());
    save.run.tier = tier;
    assert.equal(tidySave(save), null, tier);
  }
  const save = copy(honest());
  save.run.daily = { key: '2026-12-22', n: 37, par: { toString: 1 } };
  assert.equal(tidySave(save), null);
});

test('a tab knows when another one has saved since (1.1), and when nothing is being kept (1.11)', async () => {
  const { saveRun, clearRun, noteKey, behind, savingFails } = await import('../js/save.js');
  const KEY = 'funded.run.v1';
  const store = new Map();
  let full = false;
  const was = globalThis.localStorage;
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { if (full) throw new Error('full'); store.set(k, v); }, removeItem: (k) => void store.delete(k) };
  try {
    noteKey(KEY);
    assert.equal(behind(KEY), false);
    assert.equal(saveRun(newRun(TIERS.tier1, 1), null, 0), true);
    assert.equal(behind(KEY), false, 'its own save');
    store.set(KEY, '{"v":1}');
    assert.equal(behind(KEY), true, 'another tab saved');
    noteKey(KEY);
    assert.equal(behind(KEY), false);
    full = true;
    assert.equal(saveRun(newRun(TIERS.tier1, 1), null, 0), false);
    assert.equal(savingFails(), true);
    full = false;
    clearRun();
    assert.equal(savingFails(), false);
    assert.equal(behind(KEY), false);
  } finally { globalThis.localStorage = was; }
});

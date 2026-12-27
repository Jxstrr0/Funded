// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateDay, candlesUpTo, hashSeed, shockCapPct, bookAt } from '../js/engine.js';
import { effectiveRules } from '../js/rules.js';
import { SESSION, TIER1, TIERS, ENGINE, DAY_TYPES, EDGES } from '../js/config.js';

test('same seed gives the same day', () => {
  const a = generateDay({ seed: 42 });
  const b = generateDay({ seed: 42 });
  assert.deepEqual(Array.from(a.ticks), Array.from(b.ticks));
  assert.equal(a.ticker, b.ticker);
  assert.deepEqual(a.news, b.news);
});

test('day shape: 1,872 ticks, 78 candles, news count within ENGINE.news min..max', () => {
  for (let s = 0; s < 200; s++) {
    const d = generateDay({ seed: hashSeed('t', s), dayType: null }); // day types change the news (tested below)
    assert.equal(d.ticks.length, SESSION.candles * SESSION.ticksPerCandle);
    assert.equal(candlesUpTo(d, d.ticks.length - 1).length, SESSION.candles);
    assert.ok(d.news.length >= ENGINE.news.min && d.news.length <= ENGINE.news.max);
    assert.ok(d.open >= 20 && d.open <= 200);
  }
});

test('news jump is capped against the daily loss limit for a Max position', () => {
  const cap = shockCapPct(TIER1.startBalance);
  const bp = TIER1.startBalance * TIER1.buyingPowerMultiplier;
  for (let s = 0; s < 300; s++) {
    const d = generateDay({ seed: hashSeed('cap', s) });
    for (const ev of d.news) {
      const before = ev.tick === 0 ? d.open : d.ticks[ev.tick - 1];
      const shares = Math.floor(bp / before);
      const loss = Math.abs(d.ticks[ev.tick] - before) * shares;
      // allow a cent of rounding per share
      assert.ok(loss <= 0.6 * TIER1.dailyLossLimit + shares * 0.01, `loss ${loss}`);
      assert.ok(Math.abs(ev.jump) <= cap + 1e-12);
    }
  }
});

test('partial candle derives from ticks so far', () => {
  const d = generateDay({ seed: 7 });
  const cs = candlesUpTo(d, 30);
  assert.equal(cs.length, 2);
  assert.equal(cs[1].c, d.ticks[30]);
  assert.equal(cs[1].o, d.ticks[23]);
});

test('futures: fixed contract, prices on the tick grid, jump capped in dollars', async () => {
  const { TIER2 } = await import('../js/config.js');
  const c = TIER2.contract;
  const perPoint = TIER2.maxContracts * c.pointValue;
  for (let s = 0; s < 200; s++) {
    const d = generateDay({ seed: hashSeed('fut', s), dayStartBalance: TIER2.startBalance, rules: TIER2 });
    assert.equal(d.ticker, c.symbol);
    assert.ok(d.open >= c.priceMin && d.open <= c.priceMax);
    for (let i = 0; i < d.ticks.length; i += 37) assert.ok(Math.abs(d.ticks[i] / c.tickSize - Math.round(d.ticks[i] / c.tickSize)) < 1e-9);
    for (const ev of d.news) {
      const before = ev.tick === 0 ? d.open : d.ticks[ev.tick - 1];
      const loss = Math.abs(d.ticks[ev.tick] - before) * perPoint;
      // rounding to the tick grid can add up to one tick per contract
      assert.ok(loss <= 0.6 * TIER2.dailyLossLimit + c.tickValue * TIER2.maxContracts, `loss ${loss}`);
    }
  }
});

test('stock days are unchanged by the futures support', () => {
  const d = generateDay({ seed: 42 });
  assert.ok(TICKERS_OK(d.ticker));
  assert.ok(Array.from(d.ticks).every((p) => Math.abs(p * 100 - Math.round(p * 100)) < 1e-6));
});
const TICKERS_OK = (t) => /^[A-Z]{4}$/.test(t);

// Every kind of day, for careers with none of the cards marked keepsNews.
const TYPES = [undefined, null, ...Object.keys(DAY_TYPES.types)]; // undefined: whatever the seed gives
const CAREERS = [
  [[], {}],
  [['thickSkin'], {}],
  [[], { edges: ['riskFriend'], mandates: ['tightLeash'] }],
  [[], { edges: ['hotHand', 'coffee', 'thetaShield', 'deepPockets'], hot: true }],
];
const dayWith = (tier, perks, career, seed, dayType) => generateDay({
  seed: hashSeed('same', seed), dayType, dayStartBalance: TIERS[tier].startBalance + 137 * seed, rules: effectiveRules(perks, TIERS[tier], career),
});

test('the market is the one players have: change it only on purpose, with a new ENGINE.version', () => {
  let h = 0;
  for (const tier of Object.keys(TIERS)) for (const [perks, career] of CAREERS) for (const type of TYPES) for (let s = 0; s < 12; s++) {
    const d = dayWith(tier, perks, career, s, type);
    h = hashSeed(h, d.ticker, d.open, d.ticks.join(), d.news.map((e) => `${e.tick}${e.headline}`).join());
  }
  // This number was made by version 4 of the engine (0.16.2.0). Version 5 changes only days with a keepsNews card.
  assert.deepEqual([ENGINE.version, h], [5, 3149934991]);
});

test('Bigger Book and Leverage Loan never change the market', () => {
  const cards = EDGES.filter((e) => e.keepsNews).map((e) => e.id);
  assert.deepEqual(cards, ['biggerBook', 'leverageLoan']);
  for (const tier of Object.keys(TIERS)) for (const [perks, career] of CAREERS) for (const type of TYPES) for (let s = 0; s < 3; s++) {
    const without = dayWith(tier, perks, career, s, type);
    for (const held of [[cards[0]], [cards[1]], cards]) {
      assert.deepEqual(dayWith(tier, perks, { ...career, edges: [...(career.edges || []), ...held] }, s, type), without, `${tier} ${held} ${type}`);
    }
  }
});

test('Level 2 leans on the next 6 ticks, not the whole candle', () => {
  const day = (jumpAt) => ({ seed: 5, news: [], ticks: Float64Array.from({ length: 100 }, (_, i) => (i < jumpAt ? 100 : 101)) });
  const flat = bookAt(day(100), 30).bidPct;
  assert.equal(bookAt(day(37), 30).bidPct, flat, 'a move 7 ticks away stays hidden');
  assert.ok(bookAt(day(36), 30).bidPct > flat + 0.1, 'a move 6 ticks away shows');
});

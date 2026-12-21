import test from 'node:test';
import assert from 'node:assert/strict';
import { reputationFor, buyPerk, defaultMeta, canBuy } from '../js/meta.js';
import { newRun, newDay, effectiveRules, applyMulligan, closeDay, snapshot } from '../js/rules.js';
import { generateDay, bookAt } from '../js/engine.js';
import { TUTORIAL, SESSION } from '../js/config.js';
import { createTutorial } from '../js/tutorial.js';

test('reputation: days survived, best green day, pass bonus', () => {
  const h = [{ pnl: 400 }, { pnl: -200 }, { pnl: 820 }];
  assert.equal(reputationFor(h, true).total, 30 + 16 + 50);
  assert.equal(reputationFor([], false).total, 0);
  assert.equal(reputationFor([{ pnl: -300 }], false).total, 10);
});

test('perk shop: buy once, needs enough Rep', () => {
  let m = { ...defaultMeta(), rep: 100 };
  assert.equal(canBuy(m, 'mulligan'), false);
  m = buyPerk(m, 'thickSkin');
  assert.equal(m.rep, 40); assert.deepEqual(m.owned, ['thickSkin']);
  assert.equal(buyPerk(m, 'thickSkin'), m);
});

test('thick skin widens the daily loss limit by 10%', () => {
  assert.equal(effectiveRules(['thickSkin']).dailyLossLimit, 825);
  assert.equal(effectiveRules([]).dailyLossLimit, 750);
});

test('mulligan on a drawdown break leaves room that survives the close', () => {
  let run = newRun(undefined, 1, ['mulligan']);
  assert.equal(run.mulligans, 1);
  const day = newDay(run); day.realized = -1500; day.trades = 1; // balance 23,500 = floor
  run = applyMulligan(run, 23500);
  assert.equal(run.mulligans, 0);
  assert.equal(run.floor, 22750);
  const r = closeDay(run, day);
  assert.equal(r.run.floor, 22750);
  const next = newDay(r.run);
  assert.equal(snapshot(r.run, next, 100).breach, null);
});

test('tutorial day is scripted and gentle', () => {
  const d = generateDay({ seed: TUTORIAL.seed, script: TUTORIAL.script });
  assert.equal(d.ticker, 'NOVA');
  assert.equal(d.news.length, 1);
  assert.ok(d.news[0].candle > TUTORIAL.newsCandle);
  assert.ok(d.ticks.at(-1) > d.open * 0.99);
});

test('tutorial: both trades the lesson asks for make money', () => {
  const d = generateDay({ seed: TUTORIAL.seed, script: TUTORIAL.script });
  const tickMs = SESSION.realSeconds * 1000 / d.ticks.length;
  const after = (tick, ms) => d.ticks[tick + Math.round(ms / tickMs)];
  const buy = TUTORIAL.startCandle * SESSION.ticksPerCandle;
  assert.ok(after(buy, TUTORIAL.rideMs) > d.ticks[buy], 'the climb');
  const news = d.news[0].tick;
  // From "get out" until 6 s before the bell, for a slow reader.
  for (let i = news + Math.round(TUTORIAL.slideMs / tickMs); i < d.ticks.length - 6000 / tickMs; i++) assert.ok(d.ticks[i] < d.ticks[news], `the slide, tick ${i}`);
  // The slide has to end inside the day, before the bell window is over.
  assert.ok(news * tickMs + TUTORIAL.slideMs < (SESSION.realSeconds - SESSION.bellWarningSeconds) * 1000);
});

test('tutorial: walks buy, flatten, sell, flatten, and ignores other taps', () => {
  const seen = [];
  let next = null;
  let timer = null;
  const api = {
    hold() {}, allow: (l) => seen.push(l.join()), seekCandle() {}, seekBellWindow() {}, hideCoach() {},
    after: (ms, fn) => { timer = fn; }, coach: (t, h, fn) => { next = fn; }, finish: () => seen.push('end'),
  };
  const t = createTutorial(api);
  const tick = () => { const f = timer; timer = null; f(); };
  t.start(); next();
  t.onTrade('sell'); t.onTrade('buy'); tick();
  t.onTrade('flat'); tick(); next();
  t.onNews(); t.onTrade('sell'); tick();
  t.onTrade('flat'); tick();
  assert.deepEqual(seen.filter(Boolean), ['buy', 'flat', 'sell', 'flat', 'end']);
});

test('order book stays in range and is deterministic', () => {
  const d = generateDay({ seed: 99 });
  for (let t = 0; t < d.ticks.length; t += 37) {
    const b = bookAt(d, t);
    assert.ok(b.bidPct >= 0.12 && b.bidPct <= 0.88);
    assert.deepEqual(b, bookAt(d, t));
  }
});

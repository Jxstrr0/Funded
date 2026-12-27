import test from 'node:test';
import assert from 'node:assert/strict';
import { applyFill, newRun, newDay, orderDelta, snapshot, closeDay, firedLesson, targetNote, readyToPass, skipStop } from '../js/rules.js';
import { TIER1, TIER2, TIER3 } from '../js/config.js';

test('fills: add, reduce, reverse', () => {
  let p = applyFill(0, 0, 100, 10);
  assert.deepEqual(p, { qty: 100, avg: 10, realized: 0 });
  p = applyFill(p.qty, p.avg, 100, 12);
  assert.equal(p.avg, 11);
  p = applyFill(p.qty, p.avg, -50, 13);
  assert.equal(p.qty, 150); assert.equal(p.avg, 11); assert.equal(p.realized, 100);
  p = applyFill(150, 11, -200, 10);
  assert.equal(p.qty, -50); assert.equal(p.avg, 10); assert.equal(p.realized, -150);
});

test('buying power is 3.33x and caps the net position', () => {
  const run = newRun(); const day = newDay(run);
  assert.equal(day.buyingPower, 83250);
  assert.equal(orderDelta(day, 1, 1, 100), 832);
  day.qty = 800;
  assert.equal(orderDelta(day, 1, 0.25, 100), 32);  // only up to the cap
  day.qty = 208;
  assert.equal(orderDelta(day, -1, 1, 100), -832); // Max sell: long 208 -> short 624
  day.qty = -800;
  assert.equal(orderDelta(day, -1, 1, 100), -32); // short side capped too
});

test('the same size the other way closes the position exactly', () => {
  const day = newDay(newRun());
  day.qty = orderDelta(day, 1, 0.25, 100); // 208 shares
  assert.equal(orderDelta(day, -1, 0.25, 99), -208);   // the price fell: 210 would leave short 2
  assert.equal(orderDelta(day, -1, 0.25, 101), -208);  // it rose: 206 would leave long 2
  assert.equal(orderDelta(day, -1, 0.5, 100), -416);   // a bigger size still reverses
  assert.equal(orderDelta(day, 1, 0.25, 100), 208);    // the same way still adds
  day.qty = -208;
  assert.equal(orderDelta(day, 1, 0.25, 101), 208);
  day.qty = 832;
  assert.equal(orderDelta(day, -1, 0.25, 100), -208);  // a smaller size still trims
  // Futures trade whole contracts, so MAX against 5 still flips you.
  assert.equal(orderDelta({ ...newDay(newRun(TIER2), TIER2), qty: 5 }, -1, TIER2.sizes[2], 1000), -6);
});

test('max position: ~0.9% adverse move hits the daily loss limit', () => {
  const run = newRun(); const day = newDay(run);
  const price = 100;
  day.qty = orderDelta(day, 1, 1, price); day.avg = price;
  let p = price;
  while (!snapshot(run, day, p).breach) p -= 0.01;
  const move = (price - p) / price;
  assert.ok(move > 0.0085 && move < 0.0095, `move ${move}`);
  assert.equal(snapshot(run, day, p).breach, 'dailyLoss');
});

test('trailing floor rises at end of day and locks at the start balance', () => {
  let run = newRun();
  assert.equal(run.floor, 23500);
  let day = newDay(run); day.realized = 800; day.trades = 1;
  ({ run } = closeDay(run, day));
  assert.equal(run.floor, 24300);
  day = newDay(run); day.realized = 900; day.trades = 1;
  ({ run } = closeDay(run, day));
  assert.equal(run.floor, 25000); // locked
  day = newDay(run); day.realized = 0; day.trades = 1;
  const r = closeDay(run, day);
  assert.equal(r.outcome, 'pass'); // 26,700 after 3 counted days
});

test('target before day 3 does not pass early', () => {
  let run = newRun();
  const day = newDay(run); day.realized = 2000; day.trades = 1;
  const r = closeDay(run, day);
  assert.equal(r.outcome, 'next');
});

test('day without trades does not count; impossible min days fails', () => {
  let run = newRun();
  for (let i = 0; i < 2; i++) {
    const d = newDay(run);
    const r = closeDay(run, d);
    run = r.run;
    if (i === 1) assert.equal(r.outcome, 'next');
  }
  const d = newDay(run); // day 3, 0 counted, 2 days left after -> impossible
  assert.equal(closeDay(run, d).outcome, 'failMinDays');
});

test('futures: whole contracts, fixed cap, $ per point', async () => {
  const { TIER2 } = await import('../js/config.js');
  const { openPnl, applyMulligan } = await import('../js/rules.js');
  const run = newRun(TIER2); const day = newDay(run, TIER2);
  assert.equal(run.tier, 'tier2');
  assert.equal(run.floor, 47000);
  assert.equal(day.mult, 50);
  assert.equal(orderDelta(day, 1, TIER2.sizes[0], 1000), 1);
  assert.equal(orderDelta(day, 1, TIER2.sizes[2], 1000), 6);
  day.qty = 5; day.avg = 1000;
  assert.equal(orderDelta(day, 1, TIER2.sizes[1], 1000), 1);   // only up to the 6-contract cap
  assert.equal(orderDelta(day, -1, TIER2.sizes[2], 1000), -6);  // MAX sell is a full 6, long 5 -> short 1
  assert.equal(openPnl(day, 1002.5), 5 * 2.5 * 50);             // +2.5 points x 5 contracts
  const f = applyFill(5, 1000, -5, 999.75, 50);
  assert.equal(f.realized, -5 * 0.25 * 50);                     // one tick against = -$12.50 a contract
  // Max size: the daily loss limit goes in about a 0.5% move at 1000.
  day.qty = 6;
  const snap = snapshot(run, day, 1000 - TIER2.dailyLossLimit / (6 * 50), TIER2);
  assert.equal(snap.breach, 'dailyLoss');
  // Mulligan room scales with the tier's daily limit.
  const m = applyMulligan({ ...run, mulligans: 1 }, 46500, TIER2);
  assert.equal(m.floor, 46500 - TIER2.dailyLossLimit);
});

test('target met: the desk says what is left to do', () => {
  const run = { ...newRun(TIER1, 1), balance: 26600, daysCounted: 2 };
  const day = newDay(run);
  assert.match(targetNote(run, day, TIER1), /trade once today/);
  assert.match(targetNote(run, { ...day, trades: 2 }, TIER1), /close the day and you pass/);
  assert.equal(closeDay(run, { ...day, trades: 2 }, TIER1).outcome, 'pass');
  assert.match(targetNote({ ...run, daysCounted: 0 }, { ...day, trades: 2 }, TIER1), /2 more days to trade/);
  assert.match(targetNote({ ...run, daysCounted: 4 }, day, TIER1), /and you pass/);
  // CLOSE DAY is offered exactly when closing now passes.
  assert.equal(readyToPass(run, { ...day, trades: 2 }, TIER1), true);
  assert.equal(readyToPass(run, day, TIER1), false);                       // today isn't traded yet
  assert.equal(readyToPass(run, { ...day, trades: 1, qty: 5 }, TIER1), false);
  assert.equal(readyToPass({ ...run, daily: { n: 1 } }, { ...day, trades: 2 }, TIER1), false);
  assert.equal(targetNote(run, { ...day, qty: 5 }, TIER1), null);          // still in a trade
  assert.equal(targetNote(run, { ...day, realized: -200 }, TIER1), null);  // back under the target
  assert.equal(targetNote({ ...run, funded: { week: 1 } }, day, TIER1), null);
});

test('skip ahead: stops before the next headline, then at the bell', () => {
  const stop = (elapsed, times) => skipStop(elapsed, times, 180000, 5000, 3000);
  assert.equal(stop(0, [40000, 90000]), 35000);
  assert.equal(stop(40000, [40000, 90000]), 85000);  // that headline just landed
  assert.equal(stop(32001, [40000, 90000]), null);   // too close to be worth a skip
  assert.equal(stop(37000, [40000, 90000]), null);   // never past a headline
  assert.equal(stop(100000, [40000, 90000]), 180000);
  assert.equal(stop(178000, [40000]), null);
});

test('fired: the card says what would have helped', () => {
  const run = newRun(TIER1, 1);
  const base = newDay(run);
  // MAX long at $100, down $750 when bad news hit.
  const max = { ...base, qty: 832, avg: 100, tick: 500, fills: [{ tick: 300 }] };
  const px = 100 - 750 / 832;
  const news = [{ tick: 480, dir: -1 }];
  assert.match(firedLesson('dailyLoss', max, px, TIER1, { news }), /^The news went against you\. You held 4x the smallest size\. At 25%, .* \$18[78], not \$750\.$/);
  assert.doesNotMatch(firedLesson('dailyLoss', max, px, TIER1, { news: [{ tick: 480, dir: 1 }] }), /news/);
  assert.doesNotMatch(firedLesson('dailyLoss', { ...max, fills: [{ tick: 490 }] }, px, TIER1, { news }), /news/); // opened after it
  assert.match(firedLesson('dailyLoss', { ...max, qty: 208 }, px, TIER1), /Getting out sooner/);
  assert.match(firedLesson('dailyLoss', { ...base, qty: 0, avg: 0 }, 100, TIER1), /small losses/);
  assert.match(firedLesson('flatAtBell', max, px, TIER1), /FLATTEN/);
  assert.match(firedLesson('flatAtBell', max, px, TIER3), /CLOSE/);
  // Futures count contracts; options, puts against good news.
  assert.match(firedLesson('dailyLoss', { ...newDay(newRun(TIER2, 1), TIER2), qty: 6, avg: 1000, tick: 9 }, 994, TIER2), /6x .* At 1 contract, .* \$300, not \$1,800/);
  assert.match(firedLesson('dailyLoss', { ...newDay(newRun(TIER3, 1), TIER3), qty: 17, avg: 2, right: 'P', tick: 9, fills: [{ tick: 1 }] }, 0.2, TIER3, { news: [{ tick: 5, dir: 1 }] }), /^The news went against you\. You held 4x/);
});

test('the target meter rounds down, so 100% always means it is met (1.15)', async () => {
  globalThis.document ??= { getElementById: () => null, addEventListener() {} };
  const { meterPct } = await import('../js/ui.js');
  assert.equal(meterPct(1499.9 / 1500, 'target'), 99);
  assert.equal(meterPct(1, 'target'), 100);
  assert.equal(meterPct(0.29, 'target'), 29); // 0.29 * 100 is 28.999999999999996
  assert.equal(meterPct(0.996, 'daily'), 100);
});

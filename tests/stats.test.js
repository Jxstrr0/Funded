import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultStats, statsOf, recordDay, recordEdge, recordEval, recordCareer, favouriteEdge, tidyMeta } from '../js/meta.js';

test('stats: days, best day and top tier', () => {
  let s = defaultStats();
  s = recordDay(s, 'tier1', 300);
  s = recordDay(s, 'tier1', -120);
  s = recordDay(s, 'tier2', 900);
  assert.equal(s.days, 3);
  assert.equal(s.greenDays, 2);
  assert.deepEqual(s.bestDay, { pnl: 900, tier: 'tier2' });
  assert.equal(s.topTier, 'tier2');
  s = recordDay(s, 'tier1', 50); // a later lower tier doesn't lower the top
  assert.equal(s.topTier, 'tier2');
});

test('stats: evals, careers and favourite edge', () => {
  let s = defaultStats();
  s = recordEval(s, 'tier1', 'pass', 120);
  s = recordEval(s, 'tier2', 'fired', 30);
  s = recordCareer(s, 7);
  s = recordEval(s, 'tier1', 'notFunded', 40);
  s = recordCareer(s, 5);
  assert.deepEqual(s.passed, { tier1: 1, tier2: 0, tier3: 0 });
  assert.equal(s.fired, 1);
  assert.equal(s.notFunded, 1);
  assert.equal(s.careers, 2);
  assert.equal(s.longestCareer, 7);
  assert.equal(s.repEarned, 190);
  assert.equal(favouriteEdge(s), null);
  for (const id of ['coffee', 'hotHand', 'coffee']) s = recordEdge(s, id);
  assert.deepEqual(favouriteEdge(s), { id: 'coffee', n: 2 });
});

test('stats: older saves are filled in and flagged partial', () => {
  const old = statsOf({ rep: 50, runs: 3 });
  assert.equal(old.partial, true);
  assert.equal(old.careers, 0);
  assert.equal(statsOf({ rep: 0, runs: 0 }).partial, false);
  const kept = statsOf({ rep: 0, runs: 1, stats: { careers: 4, passed: { tier1: 2 } } });
  assert.equal(kept.careers, 4);
  assert.deepEqual(kept.passed, { tier1: 2, tier2: 0, tier3: 0 });
  assert.equal(kept.partial, false);
});

test('a stored record keeps only real numbers in its stats (0.13.0.1)', () => {
  const bent = tidyMeta({ rep: 5, runs: '<b>', passes: null, stats: { careers: '<a href=x>9</a>', passed: { tier1: 'x', tier2: 2 }, fired: -1, days: 4, greenDays: NaN, bestDay: { pnl: 'x' }, topTier: 'tier9', edgePicks: { coffee: 2, whisper: '<i>', __proto__: { a: 1 } }, bestDaily: { pnl: 10, n: 'x' }, partial: 'yes' } });
  const d = defaultStats();
  assert.deepEqual(bent.stats, { ...d, passed: { tier1: 0, tier2: 2, tier3: 0 }, days: 4, edgePicks: { coffee: 2 } });
  assert.equal(bent.runs, 0);
  assert.equal(bent.passes, 0);
  // a record the game wrote comes back as it was
  const real = { ...d, careers: 3, passed: { tier1: 2, tier2: 1, tier3: 0 }, fired: 2, days: 14, greenDays: 9, bestDay: { pnl: 420, tier: 'tier2' }, topTier: 'tier2', edgePicks: { coffee: 2 }, bestDaily: { pnl: 300, n: 4, tier: 'tier1' }, repEarned: 310 };
  assert.deepEqual(tidyMeta({ rep: 5, runs: 3, passes: 3, stats: real }).stats, real);
});

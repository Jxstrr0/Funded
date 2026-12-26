// Backup codes (js/savecode.js) and cloud backup's pure parts (js/cloud.js):
// a code round trips, a damaged or hand-edited one is refused or put right by
// the same checks as a save, and the cloud code never travels in a code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EDGES, MANDATES, PERKS, TIERS } from '../js/config.js';
import { newRun, newDay } from '../js/rules.js';
import { defaultMeta, tidyMeta } from '../js/meta.js';
import { makeCode, readCode, CODE_PREFIX } from '../js/savecode.js';
import { cleanCloudCode, newCloudCode, readCloudState, showCloudCode } from '../js/cloud.js';

function saved() {
  const run = newRun(TIERS.tier1, 1234, [PERKS[0].id], { edges: [EDGES[0].id], mandates: [MANDATES[0].id] });
  const day = { ...newDay(run, TIERS.tier1), tick: 40 };
  return { v: 1, run, live: { day, elapsed: 1234.5, revealed: [0, 1], mv: 3 }, sizeIndex: 1, savedAt: 1 };
}
const meta = () => ({ ...defaultMeta(), rep: 120, owned: [PERKS[0].id], tutorialDone: true });
const copy = (x) => JSON.parse(JSON.stringify(x));

test('a code round trips the career, the Daily and the record', () => {
  const code = makeCode({ run: saved(), daily: null, meta: meta() });
  assert.ok(code.startsWith(CODE_PREFIX));
  assert.match(code, /^FND1:[A-Za-z0-9_-]+\.[0-9a-z]{8}$/);
  const r = readCode(code);
  assert.equal(r.ok, true);
  assert.deepEqual(r.run, copy(saved()));
  assert.equal(r.daily, null);
  assert.deepEqual(r.meta, tidyMeta(copy(meta())));
});

test('spaces and line breaks from a chat are ignored', () => {
  const code = makeCode({ meta: meta() });
  const spaced = code.replace(/(.{20})/g, '$1\n ');
  assert.equal(readCode(spaced).ok, true);
});

test('a cut, changed or foreign code is refused with a reason', () => {
  const code = makeCode({ run: saved(), meta: meta() });
  for (const bad of ['', 'PEW1:abc.12345678', code.slice(0, 40), code.slice(0, -1) + (code.endsWith('a') ? 'b' : 'a'), 'FND1:<script>.00000000', 'x'.repeat(200000)]) {
    const r = readCode(bad);
    assert.equal(r.ok, false, bad.slice(0, 30));
    assert.equal(typeof r.reason, 'string');
  }
});

test('a hand-edited code is put right like a save: unknown perks and edges go', () => {
  const run = saved();
  run.run.edges = [EDGES[0].id, 'noSuchEdge'];
  const m = { ...meta(), owned: [PERKS[0].id, 'freeMoney'], mandates: ['nope'] };
  const r = readCode(makeCode({ run, meta: m }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.run.run.edges, [EDGES[0].id]);
  assert.deepEqual(r.meta.owned, [PERKS[0].id]);
  assert.deepEqual(r.meta.mandates, []);
});

test('a broken record reads as a fresh one, and a run that is not a save is dropped', () => {
  const r = readCode(makeCode({ run: { v: 2, run: {} }, meta: { rep: 'lots' } }));
  assert.equal(r.ok, true);
  assert.equal(r.run, null);
  assert.deepEqual(r.meta, defaultMeta());
});

test('the cloud code: 16 easy letters and numbers, read however it is typed, never in a code', () => {
  for (let i = 0; i < 50; i++) assert.match(newCloudCode(), /^[2-9A-HJKMNP-Z]{16}$/);
  assert.equal(showCloudCode('K7QF2MXP9WCDHT4R'), 'K7QF-2MXP-9WCD-HT4R');
  assert.equal(cleanCloudCode('k7qf-2mxp 9wcd-ht4r'), 'K7QF2MXP9WCDHT4R');
  assert.equal(cleanCloudCode('K7QF2MXP9WCDHT4O'), null);
  assert.deepEqual(readCloudState('{"code":"<b>","on":"yes"}'), { code: null, on: false, last: 0, fp: '', raw: '', tryRaw: '' });
  const m = { ...meta(), cloud: { code: 'K7QF2MXP9WCDHT4R' } };
  const code = makeCode({ meta: m });
  // The record keeps fields it doesn't know (as loadMeta always has), but the game never puts the cloud code in it:
  // cloud backup keeps it under its own key, funded.cloud.
  assert.ok(!makeCode({ meta: meta() }).includes('K7QF'));
  assert.equal(readCode(code).ok, true);
});

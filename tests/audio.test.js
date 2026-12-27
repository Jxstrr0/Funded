// Sound files: only the ones the sound setting plays are fetched and decoded.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AUDIO } from '../js/config.js';

const store = new Map([['funded.audio.v1', 'sfx']]);
const asked = [];
const param = () => ({ value: 0, setTargetAtTime() {}, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} });
const node = () => ({ gain: param(), connect: (x) => x, start() {}, stop() {} });
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) };
globalThis.window = { addEventListener() {}, AudioContext: class { state = 'running'; currentTime = 0; destination = {}; createGain() { return node(); } createBufferSource() { return node(); } decodeAudioData(d, ok) { ok({ duration: 1 }); } } };
globalThis.document = { hidden: false, addEventListener() {} };
globalThis.fetch = async (u) => { asked.push(u.split('/').pop()); return { ok: true, arrayBuffer: async () => new ArrayBuffer(1) }; };
const { unlockAudio, cycleAudioMode } = await import('../js/audio.js');
const settle = () => new Promise((r) => setTimeout(r, 20));
const LOOPS = ['music', 'ambience', 'dayMusic', 'rain'].map((n) => AUDIO.files[n]);

test('effects only: the music and room noise wait until music is switched on', async () => {
  unlockAudio();
  await settle();
  assert.deepEqual(asked.filter((f) => LOOPS.includes(f)), []);
  assert.equal(asked.length, Object.keys(AUDIO.files).length - LOOPS.length);
  cycleAudioMode(); // off
  cycleAudioMode(); // music and effects
  await settle();
  assert.deepEqual([...asked].sort(), Object.values(AUDIO.files).sort(), 'every file once');
});

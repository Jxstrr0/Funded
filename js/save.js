// localStorage wrapper. Every access is guarded: private mode or blocked
// storage just means no saving, never a crash.
import { EDGES, MANDATES, PERKS, SESSION, TIERS } from './config.js';

const KEY = 'funded.run.v1';
// A Daily Challenge in progress saves separately, so it never overwrites a career.
export const DAILY_KEY = 'funded.daily.v1';

// Every tab shares the same saves. `seen` is the text this page last took up or wrote under each key: when the
// stored text is something else, another tab has played on and this one is behind. It must not write then.
const seen = new Map();
const failed = new Set(); // keys whose last write didn't go through

/** This page now works from what is stored under `key`. */
export function noteKey(key) {
  try { seen.set(key, localStorage.getItem(key)); } catch { failed.add(key); } // blocked: nothing will be kept
}
export function behind(key) {
  try { return seen.has(key) && localStorage.getItem(key) !== seen.get(key); } catch { return false; }
}
/** Write a save; false when the browser won't keep it (storage full or blocked). */
export function writeKey(key, text) {
  try {
    localStorage.setItem(key, text);
    seen.set(key, text);
    failed.delete(key);
    return true;
  } catch {
    failed.add(key);
    return false;
  }
}
/** The browser isn't keeping saves, so no screen may promise that it does. */
export const savingFails = () => failed.size > 0;

export function loadRun(key = KEY) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data && data.v === 1 && data.run && typeof data.run === 'object' ? tidySave(data) : null;
  } catch {
    return null;
  }
}

const N_TICKS = SESSION.candles * SESSION.ticksPerCandle;
const DAY_MS = SESSION.realSeconds * 1000;
// The ids from `list` that the game has, each once.
const known = (list, table) => [...new Set(Array.isArray(list) ? list : [])].filter((id) => table.some((x) => x.id === id));

/**
 * Puts right a save that was damaged or edited by hand, so it can't stop the
 * game. Edges, mandates and perks the game doesn't have are dropped. A day in
 * progress whose clock isn't one the game could have saved is thrown away, so
 * that day restarts from its open: the game catches the clock up one tick at
 * a time, and a tick far below zero kept it busy for good.
 * A run whose own numbers (day, balances, history) are not real numbers
 * comes back as null: no run saved.
 * A save the game wrote itself comes back unchanged.
 */
const fin = (v) => typeof v === 'number' && Number.isFinite(v);
// The run's own numbers. A code or a cloud copy with text or null in their place was accepted and the
// desk read "BAL $NaN", "Day null of 5" (0.13.0.1): such a run is not one the game could have saved.
function runSound(run) {
  if (!Number.isInteger(run.day) || run.day < 1 || run.day > 1e6) return false;
  for (const k of ['balance', 'highEod', 'floor', 'daysCounted']) if (!fin(run[k])) return false;
  for (const k of ['seed', 'rewinds', 'mulligans', 'lastPnl']) if (k in run && !fin(run[k])) return false;
  if ('tier' in run && !(typeof run.tier === 'string' && Object.hasOwn(TIERS, run.tier))) return false;
  const daily = run.daily; // a Daily in play: its number and par are printed on the desk
  if (daily != null && (typeof daily !== 'object' || !fin(daily.n) || !fin(daily.par) || typeof daily.key !== 'string')) return false;
  if (!Array.isArray(run.history)) return false;
  for (const h of run.history) if (!h || typeof h !== 'object' || !fin(h.pnl) || !fin(h.balance)) return false;
  const f = run.funded;
  if (f != null && (typeof f !== 'object' || !fin(f.week) || !fin(f.paid) || ('weeks' in f && !Array.isArray(f.weeks)))) return false;
  return true;
}
// The numbers of a day in progress (rules.newDay): any that is not a real number restarts the day.
const DAY_NUMBERS = ['startBalance', 'buyingPower', 'mult', 'qty', 'avg', 'realized', 'trades'];

export function tidySave(data) {
  if (!runSound(data.run)) return null; // reads as no run saved; the career record is checked on its own (tidyMeta)
  if ('sizeIndex' in data && data.sizeIndex != null && !(Number.isInteger(data.sizeIndex) && data.sizeIndex >= 0)) delete data.sizeIndex;
  for (const [key, table] of [['edges', EDGES], ['mandates', MANDATES], ['perks', PERKS]]) {
    if (key in data.run) data.run[key] = known(data.run[key], table);
  }
  const live = data.live;
  if (live) {
    const d = live.day;
    const sound = d && typeof d === 'object'
      && Number.isInteger(d.tick) && d.tick >= -1 && d.tick < N_TICKS // -1 is "no tick yet"
      && Number.isFinite(live.elapsed) && live.elapsed >= 0 && live.elapsed <= DAY_MS
      && Array.isArray(live.revealed)
      && DAY_NUMBERS.every((k) => fin(d[k]));
    if (!sound) data.live = null;
  }
  return data;
}

/**
 * @param {object} run   rules.newRun state
 * @param {object|null} live  day in progress: { day, elapsed, revealed: number[] }, or null between days
 * @param {number} sizeIndex
 */
export function saveRun(run, live, sizeIndex, key = KEY) {
  // Storage full or blocked: play on without saving. The Saves card says so (savingFails).
  return writeKey(key, JSON.stringify({ v: 1, run, live, sizeIndex, savedAt: Date.now() }));
}

export function clearRun(key = KEY) {
  try { localStorage.removeItem(key); seen.set(key, null); failed.delete(key); } catch { /* ignore */ }
}

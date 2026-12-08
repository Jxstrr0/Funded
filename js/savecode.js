// Backup codes: the whole game on this phone as one line of text, to keep in
// a note, as a file, or in the cloud (js/cloud.js), and paste back on any
// device. Pure functions, no DOM; the tests run them under Node.
//
//   FND1:<payload>.<checksum>
//
// payload: base64url (no padding) of the JSON { v, run, daily, meta }, where
// run and daily are the saved career and Daily (funded.run.v1 and
// funded.daily.v1, as saveRun writes them, or null) and meta is the career
// record (funded.meta.v1). Settings stay with the phone: sound, the Passport
// stamp and cloud backup's own key are never in a code.
// checksum: 8 characters of a cyrb128 hash, so a cut-off or edited paste is
// refused instead of loading garbage.
//
// A code can come from anyone, so reading one runs every part through the
// same checks as a save from storage: tidySave for the career and the Daily,
// tidyMeta for the record. Nothing in it reaches the page as markup.

import { tidySave } from './save.js';
import { tidyMeta } from './meta.js';

export const CODE_PREFIX = 'FND1:';
/** The Worker takes up to 64 KB for Funded; a real code is a few KB. */
export const MAX_CODE = 64 * 1024;

function cyrb(str) {
  let h1 = 1779033703, h2 = 3144134277;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = Math.imul(h2 ^ k, 2869860233) ^ h1;
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return ((h1 >>> 0).toString(36) + (h2 >>> 0).toString(36)).slice(0, 8).padEnd(8, '0');
}
const checksum = (body) => cyrb(`funded:${body}`);

function toB64url(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(body) {
  const bin = atob(body.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** A saved career or Daily as it should travel: a v:1 save with a run, or null. */
const runOf = (x) => (x && typeof x === 'object' && x.v === 1 && x.run && typeof x.run === 'object' ? x : null);

/** The code for what this phone holds. `parts` are the parsed stored values. */
export function makeCode({ run = null, daily = null, meta = null } = {}) {
  const body = toB64url(JSON.stringify({ v: 1, run: runOf(run), daily: runOf(daily), meta: meta ?? null }));
  return `${CODE_PREFIX}${body}.${checksum(body)}`;
}

/**
 * Read a code. Spaces and line breaks (from a chat or a note) are ignored.
 * @returns {{ ok: true, run: object|null, daily: object|null, meta: object } | { ok: false, reason: string }}
 */
export function readCode(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'Paste a backup code first.' };
  if (text.length > MAX_CODE * 2) return { ok: false, reason: 'That is far too long to be a Funded backup code.' };
  const clean = text.replace(/\s+/g, '');
  if (!clean.startsWith(CODE_PREFIX)) return { ok: false, reason: 'That isn’t a Funded backup code. Ours start with FND1:.' };
  const rest = clean.slice(CODE_PREFIX.length);
  const dot = rest.lastIndexOf('.');
  if (dot < 0) return { ok: false, reason: 'The code is cut short. Copy the whole thing and try again.' };
  const body = rest.slice(0, dot);
  if (!/^[A-Za-z0-9_-]+$/.test(body) || checksum(body) !== rest.slice(dot + 1)) return { ok: false, reason: 'The code doesn’t check out: part of it is missing or changed. Copy it again.' };
  let data;
  try {
    data = JSON.parse(fromB64url(body));
  } catch {
    return { ok: false, reason: 'The code couldn’t be read.' };
  }
  if (!data || typeof data !== 'object' || data.v !== 1) return { ok: false, reason: 'This code is from a version of the game this one can’t read.' };
  const run = runOf(data.run);
  const daily = runOf(data.daily);
  return { ok: true, run: run && tidySave(run), daily: daily && tidySave(daily), meta: tidyMeta(data.meta) };
}

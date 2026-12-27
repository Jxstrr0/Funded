// Cloud backup: a copy of this game's own backup code (js/savecode.js) kept
// online, so a career survives a lost phone or a cleared browser. Off until
// the player switches it on. Adapted from On the Record game/ui/cloud.ts
// (8 December 2026); the same in every Longlight game.
//
// Server: Longlight's cloud saves Worker at saves.longlight.games (source
// and tests in Jxstrr0/Kelbo.Website, .github/worker/saves.js).
// PUT /v1/<game>/<cloud code> with { savedAt, code }; GET the same address
// brings it back. The Worker only checks the copy looks like this game's
// code: the game runs it through its own restore, with every save check,
// before using it. A PUT also says which copy it means to replace (`over`: the
// Worker's own `receivedAt` for it, 0 for none), so two phones sending in the
// same moment can't replace each other: the later one gets a 409 and nothing is
// written, it looks again, and the usual rules decide.
//
// The cloud code: 16 letters and numbers made on this phone (about 79 bits,
// so nobody can guess one). It is the only key to the copy, so it lives in
// its own storage key on this phone only, like the Passport stamp: never in
// a backup code or the save, and never sent in a body (the Worker files
// copies under a hash). Every storage call is wrapped: private windows and
// full storage never stop the game.

const ABC = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0, 1, I, L or O to misread
const KEEPALIVE_MAX = 60_000; // a keepalive request may carry about 64 KB at most
const MAX_TIME = 8.64e15;
const LOOKED_MS = 5 * 60_000; // closing the page leaves no time to look first: a look or a send this fresh will do
const TRIES = 8; // how many of this phone's own sent copies it remembers

export function cleanCloudCode(text) {
  // only text can be a code: String() on an object with a broken toString throws (0.13.0.1)
  const c = (typeof text === 'string' ? text : '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  return c.length === 16 && [...c].every((ch) => ABC.includes(ch)) ? c : null;
}

/** "K7QF2MXP9WCDHT4R" -> "K7QF-2MXP-9WCD-HT4R" */
export const showCloudCode = (code) => code.replace(/(.{4})(?=.)/g, '$1-');

export function newCloudCode(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  let out = '';
  while (out.length < 16) {
    for (const b of random(24)) if (b < 248 && out.length < 16) out += ABC[b % 31]; // 248 = 8 x 31: every letter equally likely
  }
  return out;
}

/** cyrb128: spots a change, nothing more (the Worker checks every copy on its own). */
export function fingerprint(str) {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1, h2, h3, h4].map((h) => (h >>> 0).toString(16).padStart(8, '0')).join('');
}

const num = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_TIME;

const hex = (v, max = 32) => (typeof v === 'string' ? v.replace(/[^0-9a-f]/g, '').slice(0, max) : '');

/** `tryRaw`: the fingerprints this phone has sent, newest first, run together (before 0.16.2.2 just the last one). */
const prints = (s) => s.match(/.{32}/g) ?? [];

/** The Worker's own time for a copy; undefined when an answer has none, and then a send doesn't say what it replaces. */
const receipt = (d) => (num(d?.receivedAt) && Number.isSafeInteger(d.receivedAt) && d.receivedAt > 0 ? d.receivedAt : undefined);

/** This phone's cloud settings from storage text; anything odd reads as "off, no code". */
export function readCloudState(raw) {
  let o;
  try {
    o = JSON.parse(raw ?? 'null');
  } catch {
    o = null;
  }
  const r = (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
  return {
    code: cleanCloudCode(r.code),
    on: r.on === true,
    last: num(r.last) ? r.last : 0,
    fp: hex(r.fp),         // the game in the last copy that went up
    raw: hex(r.raw),       // that copy's own text: a later release may read the same copy differently
    tryRaw: hex(r.tryRaw, TRIES * 32), // sent, answered or not: any of them may be the one online
  };
}

export const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  return new Date(t).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
};

export class Cloud {
  s = null;
  timer;
  sending = false;
  dirty = false;
  force = false;
  /** '', 'offline', 'failed', 'big', or 'newer': the copy online is not one this phone sent */
  error = '';
  /** That copy, for the player to choose: { backup, savedAt } */
  there = null;
  lookedAt = 0;
  /** The `receivedAt` of the copy a send means to replace: 0 for none, undefined when the Worker didn't say. */
  over;
  /** An open screen that shows the cloud's state sets this to redraw itself. */
  onChange = null;

  o;

  /**
   * @param {object} o
   * @param {string} o.url      e.g. 'https://saves.longlight.games/v1/funded/'
   * @param {string} o.key      this phone's storage key for the cloud settings
   * @param {() => string|null} o.backup  the backup code as it stands, or null when there is nothing worth keeping
   * @param {(backup: string) => string|null} [o.fingerprintOf]  the same text for the same game, however it was saved
   * @param {() => boolean} [o.busy]      true mid-moment (a trading day running): a send waits
   * @param {() => void} [o.changed]      told after every change of state, so an open screen can redraw
   * @param {number} [o.wait]   quiet time before a copy goes up, ms
   */
  constructor(o) {
    this.o = o;
    try {
      const c = this.state;
      const now = c.on && c.code && o.backup();
      this.from = now ? this.fpOf(now) : ''; // the game as the page opened: this phone's own game grows out of it
    } catch {
      this.from = '';
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => {
        if (this.dirty) void this.send(true);
      });
      document.addEventListener('visibilitychange', () => {
        if (document.hidden && this.dirty) void this.send(true);
      });
      window.addEventListener('online', () => {
        if (this.dirty) void this.send(false);
      });
    }
  }

  /** Read again when another tab changed it, so no tab puts old settings back. */
  get state() {
    let raw = this.raw;
    try {
      raw = localStorage.getItem(this.o.key);
    } catch {
      // Blocked: this visit's own settings.
    }
    if (!this.s || raw !== this.raw) {
      this.raw = raw;
      this.s = readCloudState(raw);
    }
    return this.s;
  }

  store() {
    try {
      const text = JSON.stringify(this.s);
      localStorage.setItem(this.o.key, text);
      this.raw = text;
    } catch {
      // Storage full or blocked: the switch still works for this visit.
    }
  }

  tell() {
    try {
      this.o.changed?.();
      this.onChange?.();
    } catch {
      // A screen that can't redraw never stops a backup.
    }
  }

  /** True when cloud backup is on and its last copy is newer than `days`. */
  fresh(days) {
    const c = this.state;
    return c.on && !!c.code && c.last > 0 && Date.now() - c.last < days * 864e5;
  }

  /** Try again later. */
  later(ms = this.o.wait ?? 15000) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.send(false), ms);
  }

  /** The game just saved: a copy goes up once things go quiet. */
  soon() {
    if (!this.state.on) return;
    this.dirty = true;
    if (this.timer === undefined) this.timer = setTimeout(() => void this.send(false), this.o.wait ?? 15000);
  }

  setOn(on) {
    this.state.on = on;
    this.error = '';
    this.there = null;
    this.store();
    if (on) {
      this.dirty = true;
      void this.send(false);
    }
    this.tell();
  }

  /** "Back up now": send even an unchanged game. */
  now() {
    this.force = true;
    this.dirty = true;
    void this.send(false);
  }

  /** "Keep this phone's": the copy online may be replaced after all. */
  overrule() {
    if (!this.there) return;
    this.state.raw = fingerprint(this.there.backup);
    this.there = null;
    this.error = '';
    this.store();
    this.now();
  }

  fpOf(backup) {
    return fingerprint((this.o.fingerprintOf ? this.o.fingerprintOf(backup) : backup) ?? backup);
  }

  /** Is the copy online one this phone may replace? A look that fails throws, and the send waits. */
  async look(code, mine) {
    const r = await fetch(this.o.url + code, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (r.status === 404) {
      this.over = 0;
      return true;
    }
    if (!r.ok) throw new Error(`cloud ${r.status}`);
    const d = await r.json();
    const at = receipt(d);
    if (typeof d?.code !== 'string' || !d.code) {
      this.over = at;
      return true;
    }
    const c = this.state;
    const raw = fingerprint(d.code);
    // The same game, or a text this phone sent (before 0.16.2.1, `fp` was that text's).
    const ours = [mine, this.from, c.fp, c.raw, ...prints(c.tryRaw)];
    if (ours.includes(this.fpOf(d.code)) || ours.includes(raw)) {
      this.over = at; // only a copy this phone may replace is ever named in a send
      if (c.code === code) {
        c.raw = raw; // still known as this phone's own, however many sends go unanswered after it
        this.store();
      }
      return true;
    }
    this.there = { backup: d.code, savedAt: num(d.savedAt) ? Math.min(d.savedAt, Date.now()) : Date.now() };
    return false;
  }

  async send(leaving, again = false) {
    clearTimeout(this.timer);
    this.timer = undefined;
    const c = this.state;
    if (!c.on || (!this.dirty && !this.force)) return;
    // Not now: mid-day, a send already on its way, or the page is closing with no fresh look to go by.
    // A page that was only put away still gets it later.
    if (this.sending || (this.o.busy?.() ?? false) || (leaving && Date.now() - this.lookedAt > LOOKED_MS)) return this.later();
    let code;
    let fp;
    try {
      code = this.o.backup();
      fp = code && this.fpOf(code);
    } catch {
      code = null;
    }
    if (!code) {
      this.dirty = false;
      return;
    }
    if (fp === c.fp && !this.force) {
      this.dirty = false;
      return;
    }
    if (leaving && code.length > KEEPALIVE_MAX) return; // too big to go as the page closes: it goes next time
    const first = !c.code; // nothing online yet, so nothing to look at
    if (first) {
      c.code = newCloudCode();
      this.over = 0;
      this.store();
    }
    this.dirty = false;
    this.sending = true;
    const was = this.force;
    this.force = false;
    let refused = false;
    try {
      if (!leaving && !first) {
        const mayReplace = await this.look(c.code, fp);
        const now = this.state;
        if (now.code !== c.code || !now.on) return; // switched off, or to another code, meanwhile
        if (!mayReplace) {
          this.error = 'newer';
          this.dirty = true;
          this.lookedAt = 0;
          return;
        }
        this.lookedAt = Date.now();
        this.there = null;
      }
      const raw = fingerprint(code);
      const sent = this.state;
      sent.tryRaw = [raw, ...prints(sent.tryRaw).filter((p) => p !== raw)].slice(0, TRIES).join('');
      this.store();
      const r = await fetch(this.o.url + c.code, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ savedAt: Date.now(), code, over: this.over }), // an undefined `over` is left out
        keepalive: leaving,
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      if (r.status === 409) {
        // Nothing was written: another copy got there first. Look again and let the usual rules decide, once.
        if (again) throw new Error('cloud 409');
        this.dirty = true;
        this.force = was;
        this.lookedAt = 0;
        if (leaving) this.later();
        else refused = true;
      } else if (r.status === 413) this.error = 'big';
      else if (!r.ok) throw new Error(`cloud ${r.status}`);
      else {
        const d = await r.json().catch(() => null);
        this.over = receipt(d);
        this.error = '';
        this.lookedAt = d ? Date.now() : 0; // an answer cut off: look again before a closing send
        const now = this.state;
        if (now.code !== c.code) return; // another tab moved this phone to another code: leave its settings alone
        now.last = Date.now();
        now.fp = fp;
        now.raw = raw;
        this.store();
      }
    } catch {
      this.dirty = true;
      this.force = was;
      this.error = typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'failed';
      if (!leaving) this.later(60000);
    } finally {
      this.sending = false;
      this.tell();
    }
    if (refused) await this.send(false, true);
  }

  /** Fetch the copy filed under a typed cloud code. The backup text is
   *  someone else's data until the game's own restore has checked it. */
  async find(text) {
    const code = cleanCloudCode(text);
    if (!code) return { ok: false, reason: 'A cloud code has 16 letters and numbers, like K7QF-2MXP-9WCD-HT4R.' };
    try {
      const r = await fetch(this.o.url + code, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (r.status === 404) return { ok: false, reason: 'No game is saved under that code. Check it against the other phone.' };
      if (!r.ok) throw new Error(`cloud ${r.status}`);
      const data = await r.json();
      const d = (data && typeof data === 'object' && !Array.isArray(data) ? data : {});
      if (typeof d.code !== 'string' || !d.code) return { ok: false, reason: 'The copy under that code couldn’t be read.' };
      return { ok: true, backup: d.code, savedAt: num(d.savedAt) ? Math.min(d.savedAt, Date.now()) : Date.now() };
    } catch {
      return {
        ok: false,
        reason: typeof navigator !== 'undefined' && navigator.onLine === false ? 'You’re offline. Connect and try again.' : 'The cloud didn’t answer. Try again in a minute.',
      };
    }
  }

  /** After a cloud copy has been checked and restored: this phone backs up to that code from now on. */
  adopt(text, savedAt, backup = '') {
    const code = cleanCloudCode(text);
    if (!code) return;
    let fp = '';
    try {
      const now = this.o.backup();
      fp = now ? this.fpOf(now) : '';
    } catch {
      fp = '';
    }
    // The game on this phone is now the copy in the cloud: nothing to send until it changes.
    this.s = { code, on: true, last: savedAt, fp, raw: backup && fingerprint(backup), tryRaw: '' };
    this.dirty = false;
    this.error = '';
    this.there = null;
    this.lookedAt = 0;
    this.store();
    this.tell();
  }

  /** One short word or two for the heading: "Off", "Backed up 3 min ago". */
  status() {
    const c = this.state;
    if (!c.on) return 'Off';
    if (this.sending) return 'Sending…';
    if (this.error === 'newer') return 'Paused';
    if (this.error === 'offline') return 'Offline';
    if (this.error) return 'Not sent';
    return c.last ? `Backed up ${ago(c.last)}` : 'On';
  }

  /** The line under the heading. */
  info() {
    const c = this.state;
    if (!c.on)
      return c.code
        ? 'Off. Your cloud code below still holds the last copy that went up.'
        : 'Keeps a copy of your backup code online, so it survives a lost phone. Only the game is sent, under a private cloud code, with nothing about you.';
    if (this.error === 'offline') return 'Offline. It backs up once you’re connected again.';
    if (this.error === 'newer') return 'The copy online is from another phone, so nothing was sent. Pick the game to keep.';
    if (this.error === 'big') return 'This game is too big for cloud backup. Use a backup file instead.';
    if (this.error) return 'The last copy didn’t go through. It tries again by itself.';
    if (c.code) return 'Keep your cloud code somewhere safe, like a note or a screenshot. It’s the only way to bring this game back on a new phone.';
    return 'It starts with your next save.';
  }
}

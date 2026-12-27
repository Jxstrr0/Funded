// Boot, intro, and the game state machine.
import { TIER1, TIER2, TIER3, TIERS, SESSION, PERKS, TUTORIAL, STUDIO, VERSION, EDGES, MANDATES, REGIME_TEXT, ENGINE, WEATHER, EDGE_PROPS, CLICKER, REPUTATION, DAY_TYPES, DAILY, FUNDED, ACHIEVEMENTS, FEEL, SKIP } from './config.js';
import * as fx from './fx.js';
import { generateDay, candlesUpTo, hashSeed, bookAt, haltAt } from './engine.js';
import { newRun, newDay, applyFill, orderDelta, optionOrder, snapshot, closeDay, RULE_TEXT, firedLesson, effectiveRules, applyMulligan, openPnl, targetNote, readyToPass, skipStop, fundedRules, startFunded } from './rules.js';
import { edgeById, mandateById, careerOf, openDraft, draftOffer, rerollDraft, rerollsAllowed, takeEdge, headStart, repMultiplier, unlockedOf } from './edges.js';
import { quoteAt, bs } from './options.js';
import { loadMeta, saveMeta, reputationFor, buyPerk, canBuy, recordDay, recordEdge, recordEval, recordCareer, favouriteEdge, recordPayout, recordDaily, achievementsFor, grantAchievements } from './meta.js';
import { dateKey, challengeFor, dailyOpen, streak, dailyRep, trimPlayed, shareText } from './daily.js';
import { createTutorial } from './tutorial.js';
import { Chart } from './chart.js';
import * as ui from './ui.js';
import { unlockAudio, sfx, duck, setScene, setRain, audioMode, cycleAudioMode } from './audio.js';
import { loadRun, saveRun, clearRun, noteKey, behind, savingFails, DAILY_KEY } from './save.js';
import { initClicker, setDeskMouse } from './clicker.js';
import { makeStamp, syncStamp, openStamp, passportSupported } from './passport.js';
import { makeCode, readCode } from './savecode.js';
import { Cloud, showCloudCode, ago } from './cloud.js';
import { makeSupporter, SIGN_IN_URL } from './supporter.js';
import { makeAnalytics } from './analytics.js';

// Made in Canada (Kelbo, 17 Dec 2026): the same maple leaf as longlight.games, in the line's own colour.
const LEAF = '<svg class="ll-leaf" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m11.46 24 0.27-5.14a0.57 0.57 0 0 0-0.66-0.58l-5.12 0.9 0.69-1.91a0.39 0.39 0 0 0-0.12-0.43l-5.6-4.54 1.26-0.59a0.39 0.39 0 0 0 0.2-0.47l-1.11-3.41 3.23 0.68a0.39 0.39 0 0 0 0.43-0.23l0.63-1.47 2.52 2.7a0.39 0.39 0 0 0 0.66-0.34l-1.21-6.27 1.95 1.13a0.39 0.39 0 0 0 0.54-0.16l1.98-3.88 1.98 3.88a0.39 0.39 0 0 0 0.54 0.16l1.95-1.13-1.21 6.27a0.39 0.39 0 0 0 0.66 0.34l2.52-2.7 0.63 1.47a0.39 0.39 0 0 0 0.43 0.23l3.23-0.68-1.11 3.41a0.39 0.39 0 0 0 0.2 0.47l1.26 0.59-5.6 4.54a0.39 0.39 0 0 0-0.12 0.43l0.69 1.91-5.12-0.9a0.57 0.57 0 0 0-0.66 0.58l0.27 5.14z"/></svg>';

// Save the career record, and keep the Longlight Passport stamp in step with it (js/passport.js).
function keepMeta(m) { saveMeta(m); syncStamp(m); cloud.soon(); }

/** The career record as it stands, before adding to it: another tab may have changed it. */
function freshMeta() {
  if (behind(SAVE_KEYS.meta)) meta = loadMeta();
  return meta;
}

// ---------- backup codes and cloud backup ----------

const SAVE_KEYS = { run: 'funded.run.v1', daily: DAILY_KEY, meta: 'funded.meta.v1' };

/** A stored value, parsed; null when there isn't one or it can't be read. */
function stored(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}

/** The backup code for what this phone holds, or null before there is anything worth keeping. */
function backupNow() {
  const run = stored(SAVE_KEYS.run);
  const daily = stored(SAVE_KEYS.daily);
  const m = stored(SAVE_KEYS.meta);
  if (!run && !daily && !(m && (m.tutorialDone || m.rep > 0))) return null;
  return makeCode({ run, daily, meta: m });
}

/** A backup code as plain text that is the same for the same game: no save times, one order. */
function gameText(code) {
  const r = readCode(code);
  if (!r.ok) return null;
  const sorted = (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((x) => [x, v[x]])) : v);
  return JSON.stringify([r.run && { ...r.run, savedAt: 0 }, r.daily && { ...r.daily, savedAt: 0 }, r.meta], sorted);
}

// Cloud backup (js/cloud.js): off until the player switches it on. Its switch
// and cloud code are this phone's own key, funded.cloud, never in a code.
const cloud = new Cloud({
  url: 'https://saves.longlight.games/v1/funded/',
  key: 'funded.cloud',
  backup: backupNow,
  fingerprintOf: gameText,
  busy: () => S.phase === 'running',
});

let RULES = TIER1; // tier rules with the run's perks applied
const N_TICKS = SESSION.candles * SESSION.ticksPerCandle;
const DAY_MS = SESSION.realSeconds * 1000;
const TICK_MS = DAY_MS / N_TICKS;
// Testing aid: ?speed=10 runs the clock 10x faster.
const SPEED = Math.max(1, Math.min(60, Number(new URLSearchParams(location.search).get('speed')) || 1));

// Longlight Supporter: a yes from the studio's account service (kept on this phone) shows
// the thank-you looks: a badge on the title and the studio mug and plaque on the desk.
const supporter = makeSupporter('funded.supporter');
// Anonymous play counts (js/analytics.js): cookieless notes to PostHog, only from
// funded.longlight.games, never on itch, off once the player switches them off.
const an = makeAnalytics(VERSION);
/** Never played here: no eval saved, no training day, no career finished. */
const firstVisit = () => !loadRun() && !loadRun(DAILY_KEY) && !meta.tutorialDone && !meta.runs;

const S = {
  phase: 'boot',      // boot | title | intro | dayopen | running | paused | over
  run: null,
  day: null,          // account state for the day (rules.newDay)
  market: null,       // generated day (engine.generateDay)
  elapsed: 0,         // ms of session time run so far
  prevNow: null,
  sizeIndex: RULES.defaultSizeIndex,
  revealed: new Set(),
  lastWarnSec: null,
  dirty: true,
  tutorial: null,     // tutorial controller while the guided day runs
  hold: false,        // tutorial: clock frozen
  allow: null,        // tutorial: allowed actions, null = all
  later: null,        // tutorial: { at, fn }, run when the session clock gets there
  wired: new Set(),   // Newswire: headlines already announced early
  openedAt: -1e9,     // when a card's button last opened the desk (orders ignore a double tap on it)
  filledAt: 0,        // when the last order filled (CLOSE DAY ignores a double tap)
  skipTo: null,       // SKIP AHEAD: the fast clock stops here (ms of the day), null = normal speed
  label: '',          // the day shown on the top monitor
  note: null,         // "target met" line on the desk, read out once when it changes
  tgtMet: false,      // target meter already full (for the one-time pop)
  tape: [],           // Rewind edge: recent day snapshots [{elapsed, day, revealed}]
  hinted: 0,          // Tape Reader: news markers already showing their direction
  warned: false,      // screen readers were told a rule meter passed 80%
  meterUsed: 0,       // the fuller of the two rule meters (0..1), for the heartbeat
  beatIn: 0,          // ms to the next heartbeat
  newsIn: null,       // seconds showing on the headline countdown
  holdCard: 0,        // ms the next results card waits, so the bell or the firing lands first
  halted: false,      // trading halted right now (halt days)
  saved: false,       // the run in hand is a save that can be continued (false once it has ended)
  review: false,      // end-of-day review: the chart labels each trade's P&L
};

let meta = loadMeta();
const has = (perk) => !S.tutorial && S.run?.perks?.includes(perk);
const hasEdge = (id) => !S.tutorial && !!S.run?.edges?.includes(id);

let chart;
const tierOf = (run) => (Object.hasOwn(TIERS, run?.tier ?? '') ? TIERS[run.tier] : TIER1);

const flatLabel = () => (RULES.option ? 'CLOSE' : RULES.noFlatten ? 'NO FLAT' : 'FLATTEN');
/** The day can end now with a pass: the FLATTEN button, no use while flat, becomes CLOSE DAY. */
const canCloseDay = () => !S.tutorial && (S.phase === 'running' || S.phase === 'paused') && readyToPass(S.run, S.day, RULES);
/** SKIP AHEAD takes the same button while flat: where the skip would stop, or null. Not with Blind News, where stopping would give the time away. */
function skipTarget() {
  if (S.phase !== 'running' || S.tutorial || S.day.qty || RULES.blindNews) return null;
  if (performance.now() - S.filledAt < FEEL.closeDayGuardMs) return null; // a double tap on FLATTEN isn't a SKIP AHEAD
  const real = 1000 / clockScale();
  const wire = has('newswire') ? PERKS.find((p) => p.id === 'newswire').leadSeconds * 1000 : 0;
  const times = S.market.news.filter((n) => !n.reopen || S.halted).map((n) => n.tick * TICK_MS);
  return skipStop(S.elapsed, times, DAY_MS, SKIP.leadSeconds * real + wire, SKIP.minSeconds * real);
}

/** Switch the active tier's rules (with the run's perks) and its size buttons. */
function useRules(rules) {
  RULES = rules;
  ui.setSizes(RULES.sizes, RULES.option ? 'premium budget' : 'buying power');
  ui.setActionLabels(RULES.option ? ['CALL', 'PUT', flatLabel()] : ['BUY', 'SELL', flatLabel()]);
  S.sizeIndex = Math.min(S.sizeIndex, RULES.sizes.length - 1);
  if (!RULES.option) ui.renderOptions(null);
  showDesk();
}

/** A seeded share of days are grey and rainy (WEATHER). Same career + day, same weather. */
const rainDay = (run) => !!run && !S.tutorial && !!tierOf(run).rainBackdrop && run.day >= 1
  && hashSeed(run.seed, run.day, 'weather') / 4294967296 < WEATHER.rainChance;

/** The desk for today (rain or shine), with the career's edge props on it. */
function showDesk() {
  const rain = rainDay(S.run) && RULES.rainBackdrop;
  fx.setBackdrop(rain || RULES.backdrop, { tod: !rain, rain: rain ? S.run.tier || 'tier1' : null });
  setRain(!!rain);
  syncProps(!!rain);
}

function syncProps(rain = rainDay(S.run) && !!RULES.rainBackdrop) {
  fx.setDeskProps(S.run && !S.tutorial ? S.run.tier || 'tier1' : null, S.run && !S.tutorial ? S.run.edges || [] : [], supporter.yes());
  setDeskMouse(S.run && !S.tutorial ? S.run.tier || 'tier1' : 'tier1', rain);
}

/** The run's base rules: its tier, or the tier as a funded account or a Daily Challenge. */
function baseRules(run) {
  const t = tierOf(run);
  if (run.funded) return fundedRules(t);
  if (run.daily) return { ...t, profitTarget: run.daily.par, evalDays: 1, name: `Daily #${run.daily.n} · ${t.short}`, next: null };
  return t;
}

/** Today's rules for the run: tier + perks + the career's edges and mandates. */
function applyRunRules() {
  useRules(effectiveRules(S.run.perks || [], baseRules(S.run), careerOf(S.run)));
  warmTier(tierOf(S.run));
}

/** The save slot for the run: a Daily Challenge saves apart from the career. */
const saveKey = (run = S.run) => (run?.daily ? DAILY_KEY : SAVE_KEYS.run);

// Offline play: once a career reaches a tier, ask sw.js to save that tier's
// desks (plain, morning, evening, rain, pass), desk mouse and edge props.
const warmed = new Set();
function warmTier(t) {
  const sw = navigator.serviceWorker && navigator.serviceWorker.controller;
  if (!sw || !t || warmed.has(t.id)) return;
  warmed.add(t.id);
  const urls = [t.backdrop, t.rainBackdrop, t.fundedBackdrop].filter(Boolean);
  if (t.backdrop) urls.push(t.backdrop.replace(/\.jpg$/, '-am.jpg'), t.backdrop.replace(/\.jpg$/, '-pm.jpg'));
  if (CLICKER.mouse.layout[t.id]) {
    for (const part of ['mouse', 'plate']) for (const v of ['', '-am', '-pm', '-rain']) urls.push(`${CLICKER.mouse.dir}/${t.id}-${part}${v}.webp`);
  }
  for (const id of Object.keys(EDGE_PROPS.layout[t.id] || {})) urls.push(`${EDGE_PROPS.dir}/${t.id}/${id}.webp`);
  try { sw.postMessage({ warm: urls }); } catch { /* offline saving is a bonus */ }
}

// ---------- helpers ----------

const price = () => S.market.ticks[Math.max(0, S.day.tick)];
const minuteNow = () => SESSION.marketOpenMinute + (S.elapsed / DAY_MS) * SESSION.marketMinutes;
function dayLabel() {
  // Once the day is over the run has moved on to the next one: keep this day's label for the results and the review.
  if (S.phase !== 'over') {
    S.label = S.tutorial ? 'Training'
      : S.run.daily ? `Daily #${S.run.daily.n}`
        : S.run.funded ? `Wk ${S.run.funded.week} · Day ${S.run.history.length + 1}`
          : `Day ${S.run.day} of ${RULES.evalDays}`;
  }
  return S.label;
}
const allowed = (kind) => !S.allow || S.allow.includes(kind);
const newsTime = (n) => ui.clockText(SESSION.marketOpenMinute + n.candle * SESSION.candleMinutes);
const scheduled = () => S.market.news.filter((n) => !n.reopen); // a halt's reopening isn't on the schedule
const newsTimes = () => scheduled().map((n) => newsTime(n) + (n.earnings ? ' (earnings)' : n.fed ? ' (Fed)' : '')).join(' · ');
const clockScale = () => RULES.clockScale || 1; // Coffee edge: the session runs slower
const bellLeft = () => Math.ceil((DAY_MS - S.elapsed) * clockScale() / 1000); // the bell countdown, in seconds
/** Tape Reader: a news marker shows its direction this close to the headline. */
const tapeLead = () => (hasEdge('tapeReader') ? edgeById('tapeReader').leadSeconds * 1000 / clockScale() : 0);
const hintedCount = () => S.market.news.filter((n) => n.tick * TICK_MS - S.elapsed <= tapeLead()).length;

// Options tier: premiums at a tick, and the price a position is marked at
// (the underlying, or the held side's premium).
const quotesAt = (i) => quoteAt(S.market, Math.max(0, i), RULES);
const premiumOf = (right, q) => (right === 'C' ? q.call : q.put);
const markAt = (i) => (RULES.option ? (S.day.right ? premiumOf(S.day.right, quotesAt(i)) : 0) : S.market.ticks[Math.max(0, i)]);
const mark = () => markAt(S.day.tick);

function render() {
  fx.setTimeOfDay(S.elapsed / DAY_MS);
  const last = price();
  ui.renderMarket({ ticker: S.market.ticker, last, open: S.market.open, minute: minuteNow(), dayLabel: dayLabel() });
  ui.renderL2(has('level2') && S.day.tick >= 0 ? bookAt(S.market, S.day.tick) : null);
  const m = mark();
  const snap = snapshot(S.run, S.day, m, RULES);
  const note = S.phase === 'running' && !S.tutorial ? targetNote(S.run, S.day, RULES) : null;
  ui.renderDesk(snap, S.day, S.sizeIndex, m, note);
  const closable = canCloseDay();
  const skipping = S.skipTo != null;
  ui.setFlatButton(closable ? 'CLOSE DAY' : skipping ? 'STOP SKIP' : skipTarget() != null ? 'SKIP AHEAD' : flatLabel(), closable || skipping);
  if (note && note !== S.note) ui.announce(`Target met: ${note}`);
  S.note = note;
  S.meterUsed = Math.max(snap.lossUsed, snap.ddUsed);
  const hot = S.phase === 'running' && !S.tutorial && S.meterUsed >= FEEL.heartFrom;
  fx.danger(hot);
  if (hot && !S.warned) ui.announce(`Warning: ${snap.lossUsed >= snap.ddUsed ? 'daily loss limit' : 'drawdown'} ${Math.round(S.meterUsed * 100)}% used`, true);
  if (S.phase === 'running') S.warned = hot || (S.warned && S.meterUsed >= 0.75); // slack, so hovering at 80% warns once
  if (snap.targetProgress >= 1 && !S.tgtMet && S.phase === 'running' && !S.tutorial) { fx.targetHit(); sfx.rep(); }
  S.tgtMet = snap.targetProgress >= 1 || (S.tgtMet && snap.targetProgress >= 0.95); // slack, so hovering at 100% pops once
  if (RULES.option) {
    const q = quotesAt(S.day.tick);
    const earn = S.market.news.find((n) => n.earnings);
    const done = earn && S.revealed.has(earn.tick);
    ui.renderOptions({ strike: S.market.strike, call: q.call, put: q.put, iv: q.iv, earnings: earn ? (done ? 'IV CRUSHED' : RULES.blindNews ? 'EARNINGS TODAY' : `EARNINGS ${newsTime(earn)}`) : '' });
  }
  chart.draw({
    candles: S.day.tick >= 0 ? candlesUpTo(S.market, S.day.tick) : [],
    last,
    avg: RULES.option ? S.market.strike : S.day.qty ? S.day.avg : null,
    avgLabel: RULES.option ? `STRIKE ${S.market.strike}` : undefined,
    qty: S.day.qty,
    news: S.market.news.map((n) => {
      const hinted = n.tick * TICK_MS - S.elapsed <= tapeLead();
      const revealed = S.revealed.has(n.tick) || hinted;
      const unannounced = n.reopen && S.day.tick < n.haltFrom; // a halt's reopening shows once the halt starts
      return { candle: n.candle, dir: n.dir, revealed, hidden: (RULES.blindNews && !revealed) || unannounced };
    }),
    fills: (S.day.fills || []).map((f) => ({ candle: Math.floor(f.tick / SESSION.ticksPerCandle), price: f.price, dir: f.dir, pnl: f.pnl })),
    halts: (S.market.halts || []).filter((h) => S.day.tick >= h.from).map((h) => ({ from: Math.ceil(h.from / SESSION.ticksPerCandle), to: Math.ceil(h.to / SESSION.ticksPerCandle) })),
    review: S.review,
  });
  S.dirty = false;
  return snap;
}

// ---------- saving ----------

// Saves the run, plus the day in progress while trading, so a reload resumes
// the same day at the same moment (paused, chart covered).
let lastSave = 0;
function persist(force = false) {
  if (!S.run || S.tutorial) return;
  const now = performance.now();
  if (!force && now - lastSave < SESSION.saveEveryMs) return;
  lastSave = now;
  if (behind(saveKey())) { setTimeout(catchUp, 0); return; } // another tab has played on: never write over it
  const inDay = S.phase === 'running' || S.phase === 'paused';
  S.saved = true;
  saveRun(S.run, inDay ? { day: S.day, elapsed: S.elapsed, revealed: [...S.revealed], mv: ENGINE.version } : null, S.sizeIndex, saveKey());
  cloud.soon();
}

/**
 * Another tab (or a backup restored there) changed the saves. The record is simply read again. A career in
 * play here is now an old copy, so this tab leaves it and offers the newer one.
 */
function catchUp() {
  freshMeta();
  if (S.phase === 'title') {
    if (document.getElementById('card').classList.contains('title-card')) title();
    return;
  }
  if (!S.run || S.tutorial || !playingSave() || !behind(saveKey())) return;
  ui.setPaused(false);
  ui.hideNews();
  title();
  ui.showCard(`
    <div class="eyebrow">Saves</div>
    <h2>Played on in another tab</h2>
    <p>This game went further in another tab, so this one has stopped. Nothing was lost: the title has the newer game.</p>
    <button class="cta" data-action="back">OK</button>
  `, { back: title });
}
/** This page holds a run that is still going (not one that just ended on its result card). */
const playingSave = () => ['running', 'paused', 'dayopen'].includes(S.phase) || (S.phase === 'over' && S.saved);

window.addEventListener('storage', (e) => { if (e.key === null || Object.values(SAVE_KEYS).includes(e.key)) catchUp(); });

function resumeSaved(data) {
  const key = data.run.daily ? DAILY_KEY : SAVE_KEYS.run;
  if (behind(key)) { // another tab saved since the title was drawn: take the newest
    data = loadRun(key);
    if (!data) return title();
    noteKey(key);
  }
  S.run = { edges: [], mandates: [], rewinds: 0, draft: null, ...data.run }; // saves from before edges existed
  applyRunRules();
  S.sizeIndex = Math.min(data.sizeIndex ?? RULES.defaultSizeIndex, RULES.sizes.length - 1);
  // A day saved under older market rules would resume on a different tape: restart it from the open.
  if (!data.live || data.live.mv !== ENGINE.version) { afterDraft(openDay); return; }
  S.day = data.live.day;
  S.market = generateDay({ seed: hashSeed(S.run.seed, S.run.day), dayStartBalance: S.day.startBalance, rules: RULES });
  S.elapsed = data.live.elapsed;
  S.revealed = new Set(data.live.revealed);
  S.wired = new Set(data.live.revealed);
  S.tape = [];
  recordTape(); // so a breach on the first tick after the reload can still Rewind
  S.lastWarnSec = null;
  S.halted = !!haltAt(S.market, S.day.tick);
  ui.hideCard();
  ui.hideNews();
  ui.setBell(null);
  S.phase = 'paused';
  ui.setPaused(true);
  ui.setTradingEnabled(false);
  setScene('quiet');
  render();
  persist(true); // the day is this tab's now: one still playing it elsewhere stops (catchUp)
}

// ---------- orders ----------

/** The second tap of a double tap on the card that opened the desk: not an order. */
const tooSoon = () => performance.now() - S.openedAt < FEEL.openGuardMs;

function trade(side) {
  if (S.phase !== 'running' || tooSoon() || !allowed(side > 0 ? 'buy' : 'sell')) return;
  if (S.day.locked) { sfx.denied(); ui.flashDenied('DESK LOCKED'); return; }
  if (S.halted) { sfx.denied(); ui.flashDenied('HALTED'); return; }
  if (RULES.option) return tradeOption(side > 0 ? 'C' : 'P');
  const p = price();
  const delta = orderDelta(S.day, side, RULES.sizes[S.sizeIndex], p);
  if (delta === 0) { sfx.denied(); ui.flashDenied('MAX SIZE'); setTimeout(() => (S.dirty = true), 950); return; }
  fill(delta, p, side);
  side > 0 ? sfx.buy() : sfx.sell();
  S.tutorial?.onTrade(side > 0 ? 'buy' : 'sell');
}

/** Options: CALL or PUT buys contracts of that side. One side at a time. */
function tradeOption(right) {
  const denied = (text) => { sfx.denied(); ui.flashDenied(text); setTimeout(() => (S.dirty = true), 950); };
  if (S.day.qty && S.day.right !== right) return denied(`CLOSE ${S.day.right === 'C' ? 'CALLS' : 'PUTS'} FIRST`);
  const prem = premiumOf(right, quotesAt(S.day.tick));
  const n = optionOrder(S.day, RULES.sizes[S.sizeIndex], prem, RULES);
  if (n === 0) {
    const cost = ui.money(prem * RULES.option.multiplier);
    if (optionOrder(S.day, { share: 1 }, prem, RULES) > 0) return denied(`1 CONTRACT IS ${cost} · SIZE UP`);
    return denied(S.day.qty ? 'MAX SIZE' : `1 CONTRACT IS ${cost} · OVER BUDGET`);
  }
  S.day.right = right;
  fill(n, prem, right === 'C' ? 1 : -1);
  right === 'C' ? sfx.buy() : sfx.sell();
}

function flatten() {
  if (tooSoon()) return;
  if (S.phase === 'running' && canCloseDay()) return closeDayEarly();
  if (S.phase === 'running' && (S.skipTo != null || skipTarget() != null)) return toggleSkip();
  if (S.phase !== 'running' || S.day.qty === 0 || !allowed('flat')) return;
  if (S.halted) { sfx.denied(); ui.flashDenied('HALTED'); setTimeout(() => (S.dirty = true), 950); return; }
  if (RULES.noFlatten && !(RULES.option && bellLeft() <= SESSION.bellWarningSeconds)) {
    sfx.denied();
    ui.flashDenied(RULES.option ? 'CLOSE IN THE LAST 20s' : 'NO FLATTEN · MANDATE');
    setTimeout(() => (S.dirty = true), 950);
    return;
  }
  fill(-S.day.qty, mark(), 0);
  sfx.flat();
  S.tutorial?.onTrade('flat');
}

/** Jump to 16:00 with the pass in hand. The rest of the day fills in for the review; nothing is held, so nothing changes. */
function closeDayEarly() {
  if (performance.now() - S.filledAt < FEEL.closeDayGuardMs) return; // a double tap on FLATTEN isn't a CLOSE DAY
  S.day.tick = N_TICKS - 1;
  S.elapsed = DAY_MS;
  for (const n of S.market.news) S.revealed.add(n.tick);
  S.halted = false;
  ui.hideNews();
  render();
  closingBell();
}

/** SKIP AHEAD, or back to normal speed. */
function toggleSkip() {
  S.skipTo = S.skipTo == null ? skipTarget() : null;
  S.dirty = true;
  ui.announce(S.skipTo == null ? 'Normal speed.' : 'Skipping ahead.');
}

function fill(delta, p, dir = 0) {
  S.skipTo = null; // a trade always runs at normal speed
  S.filledAt = performance.now();
  const r = applyFill(S.day.qty, S.day.avg, delta, p, S.day.mult ?? 1);
  fx.fillFlash(dir);
  const closed = Math.abs(r.qty) < Math.abs(S.day.qty) || Math.sign(r.qty) !== Math.sign(S.day.qty);
  if (closed) closeFeel(r.realized);
  // Kept for the chart markers and the end-of-day review (and the Daily share squares).
  (S.day.fills ||= []).push({ tick: Math.max(0, S.day.tick), price: price(), dir, pnl: closed ? r.realized : 0 });
  S.day.qty = r.qty;
  S.day.avg = r.avg;
  S.day.realized += r.realized;
  if (r.qty === 0) S.day.right = null;
  S.day.trades += 1;
  S.dirty = true;
  persist(true);
  ui.announce(fillWords(r.realized));
}

/** Closing a trade: a win climbs, a loss drops, and the size of it sets how hard. */
function closeFeel(realized) {
  const k = Math.min(1, Math.abs(realized) / RULES.dailyLossLimit);
  const big = k >= FEEL.closeBig;
  fx.pnlPop(realized, big);
  if (k < FEEL.closeQuiet) return;
  realized > 0 ? sfx.win(k) : sfx.loss(k);
  if (big) fx.screenFlash(realized > 0 ? 'pass' : 'fired');
  fx.buzz(realized > 0 ? [12, 40, 12 + Math.round(40 * k)] : 30 + Math.round(90 * k));
}

/** A headline lands: harder with more on the line, and a different buzz for and against you. */
function newsFeel(i) {
  const held = S.day.qty ? openPnl(S.day, markAt(i)) - openPnl(S.day, markAt(i - 1)) : 0;
  const k = Math.min(1, Math.abs(held) / (RULES.dailyLossLimit * ENGINE.news.shockCapShareOfDailyLimit));
  const [lo, hi] = FEEL.newsShake;
  ui.shake(lo + (hi - lo) * k);
  duck();
  sfx.news();
  sfx.thump(k);
  if (k > 0.1) fx.screenFlash(held > 0 ? 'pass' : 'fired');
  fx.buzz(!held ? 25 : held > 0 ? [15, 30, 15, 30, 40] : 60 + Math.round(120 * k));
}

/** The seconds to the next marked headline, while it's close enough to count. Newswire has its own warning. */
function countToNews() {
  const ev = RULES.blindNews || has('newswire') ? null : scheduled().find((n) => n.tick * TICK_MS > S.elapsed);
  const s = ev ? Math.ceil((ev.tick * TICK_MS - S.elapsed) * clockScale() / 1000) : Infinity;
  const show = s <= FEEL.newsCountSeconds ? s : null;
  if (show === S.newsIn) return;
  S.newsIn = show;
  ui.setNewsIn(show);
  if (show) sfx.warn(false);
}

/** The heartbeat while a rule meter is nearly full: faster the closer it gets. */
function heartbeat(dt) {
  if (S.tutorial || S.day.locked || S.meterUsed < FEEL.heartFrom) { S.beatIn = 0; return; }
  S.beatIn -= dt;
  if (S.beatIn > 0) return;
  const [slow, fast] = FEEL.heartMs;
  S.beatIn = slow + (fast - slow) * (S.meterUsed - FEEL.heartFrom) / (1 - FEEL.heartFrom);
  sfx.heart();
  fx.buzz([12, 110, 10]);
}

/** Show a results card, after the bell or the firing has had its moment (S.holdCard). */
function showResult(show) {
  const wait = S.holdCard;
  S.holdCard = 0;
  wait ? setTimeout(() => { if (S.phase === 'over') show(); }, wait) : show(); // not if catchUp left for the title meanwhile
}

/** The fill as words for screen readers: the new position, and any realized P&L. */
function fillWords(realized) {
  const d = S.day;
  const pnl = Math.round(realized) ? ` Realized ${ui.signed(realized).text.replace('▲', 'up').replace('▼', 'down')}.` : '';
  if (!d.qty) return `Flat.${pnl}`;
  if (d.right) return `${d.qty} ${d.right === 'C' ? 'call' : 'put'}${d.qty > 1 ? 's' : ''} at ${d.avg.toFixed(2)}.${pnl}`;
  const n = Math.abs(d.qty).toLocaleString('en-US');
  return `${d.qty > 0 ? 'Long' : 'Short'} ${n} ${RULES.contract ? 'contracts' : 'shares'} at ${d.avg.toFixed(2)}.${pnl}`;
}

// ---------- the loop ----------

function processTick(i) {
  S.day.tick = i;
  const ev = S.market.news.find((n) => n.tick === i);
  if (ev && !S.revealed.has(i)) {
    S.revealed.add(i);
    ui.showNews(ev);
    S.newsIn = null;
    newsFeel(i);
    S.tutorial?.onNews();
  }
  const h = S.market.halts?.length ? haltAt(S.market, i) : null;
  if (!!h !== S.halted) setHalted(h);
  if (S.tutorial || S.day.locked) return true; // no firing in training or on a locked desk
  if (hasEdge('stopDiscipline') && !S.halted && S.day.qty && openPnl(S.day, markAt(i)) <= -edgeById('stopDiscipline').atShareOfLimit * RULES.dailyLossLimit) {
    fill(-S.day.qty, markAt(i), 0);
    sfx.flat();
    ui.showNotice('STOP DISCIPLINE · position flattened');
  }
  const snap = snapshot(S.run, S.day, markAt(i), RULES);
  if (snap.breach) return breach(snap.breach) === 'mulligan';
  return true;
}

/** The order buttons for the desk as it stands: a locked desk can only skip ahead. */
const enableTrading = () => ui.setTradingEnabled(!S.halted && !S.day.locked, !S.halted);

/** A halt starts (h) or ends (null): the order buttons go dead while it lasts. */
function setHalted(h) {
  S.halted = !!h;
  if (S.phase === 'running') enableTrading();
  if (h) {
    S.skipTo = null;
    const until = ui.clockText(SESSION.marketOpenMinute + Math.ceil(h.to / SESSION.ticksPerCandle) * SESSION.candleMinutes);
    const ev = S.market.news.find((n) => n.halts); // it landed a tick ago: keep it readable
    ui.showNotice(`${ev ? `${ev.dir > 0 ? '▲' : '▼'} ${ev.headline}` : 'TRADING'} · HALTED to ${until}`);
    fx.buzz([20, 30, 20]);
  }
  S.dirty = true;
}

/**
 * A rule broke. Rewind (an edge) winds the tape back and pauses; Mulligan
 * forgives it once per eval; otherwise you're fired. Returns what happened:
 * 'rewind' | 'mulligan' | 'fired'.
 */
function breach(rule) {
  if (S.run.rewinds > 0 && S.tape.length) { rewind(rule); return 'rewind'; }
  if (S.run.mulligans > 0) { useMulligan(rule); return 'mulligan'; }
  fire(rule);
  return 'fired';
}

/** Rewind edge: restore the day as it was a few seconds ago, paused. */
function rewind(rule) {
  const back = edgeById('rewind').seconds * 1000 / clockScale();
  const at = S.elapsed - back;
  const snap = [...S.tape].reverse().find((t) => t.elapsed <= at) || S.tape[0];
  S.day = structuredClone(snap.day);
  S.elapsed = snap.elapsed;
  S.revealed = new Set(snap.revealed);
  S.wired = new Set(snap.revealed);
  S.halted = !!haltAt(S.market, S.day.tick);
  S.tape = S.tape.filter((t) => t.elapsed <= snap.elapsed);
  S.run = { ...S.run, rewinds: S.run.rewinds - 1 };
  S.lastWarnSec = null;
  S.phase = 'paused';
  ui.hideNews();
  ui.setBell(null);
  ui.setPaused(true, { title: 'Rewind', sub: `${RULE_TEXT[rule].name}. The tape went back ${Math.round(back * clockScale() / 1000)}s. Tap to resume and fix it.` });
  ui.setTradingEnabled(false);
  fx.danger(false);
  fx.screenFlash('bell');
  fx.buzz([30, 40, 30]);
  sfx.mulligan();
  setScene('quiet');
  render();
  ui.showNotice(`REWIND USED · ${RULE_TEXT[rule].name}`);
  persist(true);
}

/** Keep a snapshot of the day every half second of session time, for Rewind. */
function recordTape() {
  if (!S.run.rewinds || S.tutorial) return;
  const lastT = S.tape[S.tape.length - 1];
  if (lastT && S.elapsed - lastT.elapsed < 500) return;
  S.tape.push({ elapsed: S.elapsed, day: structuredClone(S.day), revealed: [...S.revealed] });
  const keep = (edgeById('rewind').seconds + 5) * 1000;
  while (S.tape.length && S.tape[0].elapsed < S.elapsed - keep) S.tape.shift();
}

function useMulligan(rule) {
  if (S.day.qty) {
    const r = applyFill(S.day.qty, S.day.avg, -S.day.qty, mark(), S.day.mult ?? 1);
    S.day.qty = r.qty; S.day.avg = r.avg; S.day.realized += r.realized; S.day.right = null;
  }
  S.run = applyMulligan(S.run, S.day.startBalance + S.day.realized, RULES);
  S.day.locked = true;
  enableTrading();
  ui.shake();
  fx.screenFlash('bell');
  fx.buzz([30, 40, 30]);
  sfx.mulligan();
  ui.showNotice(`MULLIGAN USED · ${RULE_TEXT[rule].name}. Desk locked for today.`);
  S.dirty = true;
  persist(true);
}

// Tutorial: jump the session clock forward, processing ticks without rules.
function seekTo(ms) {
  S.elapsed = Math.max(S.elapsed, Math.min(DAY_MS - 1, ms));
  const target = Math.min(N_TICKS - 1, Math.floor(S.elapsed / TICK_MS));
  for (let i = S.day.tick + 1; i <= target; i++) processTick(i);
  S.dirty = true;
  render();
}

function frame(now) {
  requestAnimationFrame(frame);
  if (S.phase !== 'running' || S.hold) { S.prevNow = null; return; }
  if (S.prevNow == null) S.prevNow = now;
  const dt = (Math.min(now - S.prevNow, SESSION.maxFrameMs) * SPEED) / clockScale();
  S.prevNow = now;
  if (S.skipTo == null) S.elapsed = Math.min(DAY_MS, S.elapsed + dt);
  else {
    S.elapsed = Math.min(S.skipTo, S.elapsed + dt * SKIP.speed);
    if (S.elapsed >= S.skipTo) { S.skipTo = null; S.dirty = true; }
  }
  fx.setTimeOfDay(S.elapsed / DAY_MS);

  const target = Math.min(N_TICKS - 1, Math.floor(S.elapsed / TICK_MS));
  for (let i = S.day.tick + 1; i <= target; i++) {
    if (!processTick(i)) return;
    S.dirty = true;
    if (S.hold) break; // the lesson stops the clock on the headline itself
  }
  if (S.later && S.elapsed >= S.later.at) { const { fn } = S.later; S.later = null; fn(); }
  if (S.phase !== 'running') return; // training just ended
  if (S.hold) { render(); return; }
  countToNews();
  heartbeat(dt);
  recordTape();
  if (tapeLead()) { // Tape Reader markers appear between ticks: redraw when one does
    const hinted = hintedCount();
    if (hinted !== S.hinted) { S.hinted = hinted; S.dirty = true; }
  }

  // Newswire: headline and direction a few seconds early.
  if (has('newswire')) {
    const lead = PERKS.find((p) => p.id === 'newswire').leadSeconds * 1000;
    for (const ev of S.market.news) {
      const until = ev.tick * TICK_MS - S.elapsed;
      if (until > 0 && until <= lead && !S.wired.has(ev.tick)) {
        S.wired.add(ev.tick);
        ui.showNews(ev, { early: Math.ceil(until / 1000) });
        sfx.news();
      }
    }
  }

  // Bell countdown.
  const left = bellLeft();
  if (left <= SESSION.bellWarningSeconds && left > 0) {
    ui.setBell(left, S.day.qty !== 0, RULES.option ? 'CLOSE' : RULES.noFlatten ? 'CLOSE OUT' : 'FLATTEN');
    if (left !== S.lastWarnSec) { S.lastWarnSec = left; if (S.skipTo == null) sfx.warn(S.day.qty !== 0); }
  }

  if (S.dirty) { render(); persist(); }
  else ui.renderMarket({ ticker: S.market.ticker, last: price(), open: S.market.open, minute: minuteNow(), dayLabel: dayLabel() });

  if (S.elapsed >= DAY_MS) closingBell();
}

// ---------- pause ----------

function pause() {
  if (S.phase !== 'running') return;
  S.phase = 'paused';
  if (S.skipTo != null) { S.skipTo = null; render(); }
  ui.setPaused(true);
  ui.setTradingEnabled(false);
  fx.danger(false);
  setScene('quiet');
  persist(true);
  pauseCard();
}

function resume() {
  if (S.phase !== 'paused') return;
  if (pauseUp) { pauseUp = false; ui.hideCard(); S.openedAt = performance.now(); }
  unlockAudio();
  S.phase = 'running';
  S.prevNow = null;
  S.newsIn = null; // a reload cleared the banner: count from here
  ui.setPaused(false);
  enableTrading();
  setScene('day');
}

document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); else lookAgain(); });
window.addEventListener('pageshow', lookAgain);

/** Back in view: another tab may have played on, or the date may have changed under the title's Daily. */
function lookAgain() {
  if (S.phase === 'boot') return;
  if ([SAVE_KEYS.run, SAVE_KEYS.daily, SAVE_KEYS.meta].some(behind)) catchUp();
  if (S.phase === 'title' && titleDay !== dateKey() && document.getElementById('card').classList.contains('title-card')) title();
}
window.addEventListener('pagehide', pause);

// ---------- flow ----------

/**
 * Start an eval. A new career starts at Tier 1 with the perks owned now and
 * the mandates chosen for it (Head Start adds a random edge).
 */
function startRun(tierId = 'tier1', perks = meta.owned, mandates = []) {
  if (behind(SAVE_KEYS.run)) return title(); // another tab started or finished one
  clearRun();
  endTutorial();
  S.run = headStart({ ...newRun(TIERS[tierId], undefined, perks, { mandates }), unlocked: unlockedOf(meta) });
  applyRunRules();
  S.sizeIndex = RULES.defaultSizeIndex;
  openDay();
}

/** New career from a menu: first choose mandates (once the player has finished a run). */
function newCareer() {
  if (meta.runs < 1) return intro(() => startRun());
  mandateCard(new Set(meta.mandates || []));
}

/** New eval from the title with a career saved: say what it costs first. */
function replaceCareer(run, go) {
  const at = run.funded ? `Your funded account is in week ${run.funded.week}` : `Your ${tierOf(run).short} eval is on day ${run.day}`;
  ui.showCard(`
    <div class="eyebrow">New eval</div>
    <h2>Give up this career?</h2>
    <p>${ui.esc(at)}, with ${ui.money(run.balance)} in the account. A new eval starts over at Tier 1 and ends that one for good.</p>
    <p>You keep your Rep and perks and lose your edges.</p>
    <button class="cta" data-action="back">Keep my career</button>
    <button class="cta ghost" data-action="go">Start over</button>
  `, { back: title, go });
}

function mandateCard(picked) {
  const bonus = [...picked].reduce((s, id) => s + mandateById(id).repBonus, 0);
  const list = MANDATES.map((m) => {
    const on = picked.has(m.id);
    return `<div class="perk edge"><h3>${ui.esc(m.name)} <span class="rep">+${Math.round(m.repBonus * 100)}% Rep</span></h3><p>${ui.esc(m.desc)}</p>
      <button class="buy toggle${on ? ' on' : ''}" aria-pressed="${on}" data-action="m_${m.id}">${on ? 'On' : 'Off'}</button></div>`;
  }).join('');
  const actions = {
    go: () => {
      meta = { ...freshMeta(), mandates: [...picked] };
      keepMeta(meta);
      intro(() => startRun('tier1', meta.owned, [...picked]));
    },
    back: title,
  };
  for (const m of MANDATES) {
    actions['m_' + m.id] = () => {
      const next = new Set(picked);
      next.has(m.id) ? next.delete(m.id) : next.add(m.id);
      sfx.stamp(next.has(m.id));
      mandateCard(next);
    };
  }
  ui.showCard(`
    <div class="eyebrow">New career · mandates</div>
    <h2>Rep <span class="rep">x${(1 + bonus).toFixed(2)}</span></h2>
    <p style="font-size:3.2cqw">Optional. Each one makes the whole career harder and pays extra Rep, win or lose. Leave them off for a normal eval.</p>
    ${list}
    <button class="cta" data-action="go" style="margin-top:4cqw">Start eval</button>
    <button class="cta ghost small" data-action="back">Back</button>
  `, actions);
}

// ---------- edges ----------

/** Show the pending edge pick, if any, then carry on with `next`. */
function afterDraft(next, { rerolled = false } = {}) {
  const offer = draftOffer(S.run);
  if (!S.run.draft || !offer.length) {
    if (S.run.draft) { S.run = { ...S.run, draft: null }; persist(true); }
    return next();
  }
  rerolled ? sfx.reroll() : sfx.deal();
  if (offer.some((id) => edgeById(id).weight <= 1)) setTimeout(sfx.rare, 380);
  const left = rerollsAllowed(S.run.perks) - S.run.draft.rerolls;
  const cards = offer.map((id) => {
    const e = edgeById(id);
    return `<div class="perk edge${e.weight <= 1 ? ' rare' : ''}"><img class="edge-art" src="${EDGE_PROPS.cards}/${id}.webp" alt=""><h3>${ui.esc(e.name)}${e.weight <= 1 ? ' <span class="tag">RARE</span>' : ''}${e.cursed ? ' <span class="tag cursed">CURSED</span>' : ''}</h3><p>${ui.esc(e.desc)}</p>
      <button class="buy" data-action="e_${id}">Take</button></div>`;
  }).join('');
  const actions = {
    reroll: () => { S.run = rerollDraft(S.run); persist(true); afterDraft(next, { rerolled: true }); },
  };
  for (const id of offer) {
    actions['e_' + id] = () => {
      S.run = takeEdge(S.run, id);
      bumpStats((st) => recordEdge(st, id));
      persist(true);
      sfx.pick();
      syncProps();
      next();
    };
  }
  const held = S.run.edges.map((id) => edgeById(id).name).join(', ');
  ui.showCard(`
    <div class="eyebrow">Pick an edge</div>
    <h2>Take one</h2>
    <p style="font-size:3.2cqw">You keep it until you're fired.</p>
    ${cards}
    ${left > 0 ? `<button class="cta ghost small" data-action="reroll" style="margin-top:3cqw">Reroll (${left} left)</button>` : ''}
    ${held ? `<div class="fine">Held: ${ui.esc(held)}</div>` : ''}
  `, actions);
}

function careerRows() {
  const r = S.run;
  const out = [];
  if (r.edges.length) out.push(['Edges', r.edges.map((id) => edgeById(id).name).join(', ') + (r.edges.includes('rewind') ? ` (${r.rewinds} rewind left)` : '')]);
  if (r.mandates.length) out.push(['Mandates', r.mandates.map((id) => mandateById(id).name).join(', ')]);
  return out;
}

/** Day-open lines from perks and edges: the morning's trend, the first headline. */
function insightRows() {
  const out = [];
  if (RULES.hot) out.push(['Hot Hand', 'Sizes and loss limit +20% today', 'up']);
  if (has('premarket')) out.push(['Pre-market', REGIME_TEXT[S.market.regimes[0]] || '']);
  if (hasEdge('whisper') && S.market.news.length) {
    const n = S.market.news[0];
    out.push(['Whisper', `${RULES.blindNews ? 'First headline' : newsTime(n)}: ${n.dir > 0 ? '▲ good news' : '▼ bad news'}`, n.dir > 0 ? 'up' : 'down']);
  }
  return out;
}

function openDay() {
  applyRunRules();
  S.day = newDay(S.run, RULES);
  S.market = generateDay({ seed: hashSeed(S.run.seed, S.run.day), dayStartBalance: S.day.startBalance, rules: RULES });
  S.day.type = S.market.type || null;
  S.elapsed = 0;
  S.revealed = new Set();
  S.wired = new Set();
  S.tape = [];
  S.lastWarnSec = null;
  S.halted = false;
  S.review = false;
  S.tgtMet = true; // no pop for a target already met before the open
  S.phase = 'dayopen';
  setScene('menu');
  ui.hideNews();
  ui.setBell(null);
  ui.setPaused(false);
  ui.setTradingEnabled(false);
  render();
  persist(true);

  const r = S.run;
  const eyebrow = r.daily
    ? `Daily #${r.daily.n} · ${tierOf(r).short}${r.daily.practice ? ' · Practice' : ''}`
    : r.funded
      ? `Funded · Week ${r.funded.week} · Day ${r.history.length + 1} of ${FUNDED.weekDays}`
      : `${RULES.name.split(' · ')[0]} · Day ${r.day} of ${RULES.evalDays}`;
  const goal = r.daily
    ? [['Par', `+${ui.money(r.daily.par)}`]]
    : r.funded
      ? [['Payout', `${Math.round(FUNDED.split * 100)}% of a green week (${Math.round(FUNDED.bonusSplit * 100)}% from ${ui.money(RULES.startBalance + FUNDED.bonusAt)})`], ['Paid out so far', ui.money(r.funded.paid)]]
      : [['Target balance', ui.money(RULES.startBalance + RULES.profitTarget)], ['Trading days counted', `${r.daysCounted} of ${RULES.minTradingDays}`]];
  const first = r.day === 1 && !r.daily;
  if (first && r.tier === 'tier1' && !meta.runs) return firstDayCard(eyebrow);
  const show = () => ui.showCard(`
    <div class="eyebrow">${ui.esc(eyebrow)}${rainDay(r) ? ' · Rain' : ''}</div>
    <h2>${ui.esc(S.market.ticker)} <span class="open">opens $${S.market.open.toFixed(2)}</span></h2>
    ${dayTypeLine()}
    ${RULES.blindNews ? `<p>${scheduled().length} headline${scheduled().length > 1 ? 's' : ''} today. Blind News hides the times.</p>` : `<p>News at <b>${newsTimes()}</b>.</p>`}
    ${RULES.option && first ? `<p>Options: tap <b>CALL</b> if you think it rises, <b>PUT</b> if it falls. You can only lose what you paid. Contracts lose value all day, and a lot of it the moment earnings land.</p>` : ''}
    ${RULES.contract && first ? `<p>Futures: you trade whole <b>contracts</b>. Every ${RULES.contract.tickSize.toFixed(2)} tick is <b>$${RULES.contract.tickValue.toFixed(2)}</b> a contract. The most you can hold is ${RULES.maxContracts}, and that moves fast.</p>` : ''}
    ${ui.rows([
      ['Balance', ui.money(r.balance)],
      ...(RULES.contract
        ? [['Contract', `${RULES.contract.symbol} · $${RULES.contract.pointValue} a point`], ['Max position', `${RULES.maxContracts} contracts`]]
        : RULES.option
          ? [['Strike', `${S.market.strike} calls & puts, expire 16:00`], ['Premium budget', `${ui.money(RULES.option.premiumBudget)} a position`]]
          : [[`Buying power (${RULES.buyingPowerMultiplier}x)`, ui.money(S.day.buyingPower)]]),
      ['Daily loss limit', ui.money(-RULES.dailyLossLimit)],
      ['Fired at (DD)', ui.money(r.floor)],
      ...goal,
      ...(r.perks.length ? [['Perks', r.perks.map((id) => PERKS.find((p) => p.id === id).name).join(', ') + (r.perks.includes('mulligan') ? ` (${r.mulligans} mulligan left)` : '')]] : []),
      ...careerRows(),
      ...insightRows(),
    ])}
    <button class="cta" data-action="go">Open the market</button>
    <div class="fine">${RULES.bellClerk ? 'Bell Clerk closes anything still open at 16:00.' : `${RULES.option ? 'Close every contract' : 'Be flat'} by the 16:00 bell or you're fired.`}</div>
  `, { go: beginDay });
  // First time at a new desk: explain it before the day opens.
  const guide = { tier2: 'futures', tier3: 'options' }[r.tier];
  if (guide && !meta.seen?.[guide]) {
    freshMeta();
    meta = { ...meta, seen: { ...(meta.seen || {}), [guide]: dateKey() } };
    keepMeta(meta);
    return guideCard(guide, show, 'Got it', RULES);
  }
  show();
}

/** The day type, if today has one: a line for the day-open card. */
function dayTypeLine() {
  const t = S.market.type;
  if (!t || !DAY_TYPES.types[t]) return '';
  const T = DAY_TYPES.types[t];
  const name = t === 'fed' && RULES.option ? 'Earnings day' : T.name;
  const text = {
    gap: () => `${S.market.gap > 0 ? '▲ Up' : '▼ Down'} ${Math.abs(S.market.gap * 100).toFixed(1)}% overnight. The first hour is wild.`,
    fed: () => `Quiet until ${RULES.blindNews ? 'one big release' : `the ${RULES.option ? 'earnings release' : 'Fed'} at ${ui.clockText(SESSION.marketOpenMinute + T.candle * SESSION.candleMinutes)}`}. One big move.`,
    trend: () => 'One direction all day. The news is smaller.',
    halt: () => `One headline stops trading for ${T.candles * SESSION.candleMinutes} minutes. It jumps again when it reopens.`,
  }[t]();
  return `<p class="daytype"><b>${ui.esc(name)}.</b> ${ui.esc(text)}</p>`;
}

/** The very first real day: the goal, the ways out, and one plan. The full card comes from day 2. */
function firstDayCard(eyebrow) {
  ui.showCard(`
    <div class="eyebrow">${ui.esc(eyebrow)}</div>
    <h2>Your first real day</h2>
    <p>Today's stock is <b>${ui.esc(S.market.ticker)}</b>. News lands at <b>${newsTimes()}</b>.</p>
    ${dayTypeLine()}
    ${ui.rows([
    ['Make', `+${ui.money(RULES.profitTarget)} in ${RULES.evalDays} days`, 'up'],
    ['Trade on', `at least ${RULES.minTradingDays} of those days`],
    ['Fired if you lose', `${ui.money(RULES.dailyLossLimit)} in a day`, 'down'],
    ['Fired if you hold', 'past the 16:00 bell', 'down'],
  ])}
    <p class="lesson"><b>A first plan:</b> stay on ${ui.esc(RULES.sizes[0].label)}. Wait for a ◆, trade the way the news goes, then tap <b>FLATTEN</b> after a few seconds. Size up once it's working. Nothing happening? <b>SKIP AHEAD</b> runs the clock to the next ◆.</p>
    <button class="cta" data-action="go">Open the market</button>
  `, { go: beginDay });
}

function beginDay() {
  unlockAudio();
  ui.hideCard();
  S.openedAt = performance.now();
  S.day.tick = -1;
  processTick(0);
  S.phase = 'running';
  S.prevNow = null;
  ui.setTradingEnabled(true);
  setScene('day');
  S.tgtMet = snapshot(S.run, S.day, mark(), RULES).targetProgress >= 1;
  render();
  persist(true);
}

function closingBell() {
  S.phase = 'over';
  ui.setBell(null);
  ui.setTradingEnabled(false);
  duck(1.8);
  sfx.bell();
  fx.screenFlash('bell');
  fx.danger(false);
  S.holdCard = FEEL.bellHoldMs;
  setScene('menu');
  if (S.tutorial) return finishTutorial(S.day.qty !== 0);
  if (S.day.qty !== 0 && RULES.bellClerk) { // Bell Clerk: closed for you at the last price
    fill(-S.day.qty, mark(), 0);
    sfx.flat();
    ui.showNotice('BELL CLERK · position closed at the bell');
  }
  if (S.day.qty !== 0 && breach('flatAtBell') !== 'mulligan') return;

  S.day.type = S.market.type || null;
  const { run, outcome, result, week } = closeDay(S.run, S.day, RULES);
  an.track('day_closed', { tier: S.run.tier, day: result.day, green: result.pnl > 0, outcome, daily: !!S.run.daily, funded: !!S.run.funded });
  const earned = earn({ kind: 'day', type: result.type, pnl: result.pnl });
  S.saved = false;
  if (S.run.daily) { clearRun(DAILY_KEY); return dailyOver({ pnl: result.pnl }, earned); }
  bumpStats((st) => recordDay(st, S.run.tier, result.pnl));
  const prevFloor = S.run.floor;
  const goOn = outcome === 'next' || outcome === 'payout';
  S.run = goOn ? openDraft(run) : run;
  if (goOn) persist(true);
  else clearRun();
  if (outcome === 'payout') return payout(week, result, earned);
  if (outcome === 'pass') return passed(earned);
  if (outcome === 'failTarget' || outcome === 'failMinDays') return evalOver(outcome === 'failTarget' ? 'target' : 'minDays', earned);

  const pnl = ui.signed(result.pnl);
  const f = run.funded;
  const toTarget = RULES.startBalance + RULES.profitTarget - run.balance;
  const week5 = f ? FUNDED.weekDays - run.history.length : 0;
  resultCard(`
    <div class="eyebrow">${f ? `Funded · Week ${f.week} · Day ${run.history.length}` : `Day ${result.day}`} closed</div>
    <h2 class="stamp ${pnl.cls}">${pnl.text}</h2>
    ${f ? `<p>${week5} day${week5 === 1 ? '' : 's'} to the payout.</p>` : `<p>${result.counted ? 'Day counted toward your minimum.' : 'No trades today, so this day did not count.'}</p>`}
    ${ui.rows([
      ...(result.refund ? [['Insurance refund', `+${ui.money(result.refund)}`, 'up']] : []),
      ['Balance', ui.money(run.balance)],
      ...(f
        ? weekRows('Week so far', run.history.reduce((s, d) => s + d.pnl, 0), run.balance - RULES.startBalance)
        : [['Trading days counted', `${run.daysCounted} of ${RULES.minTradingDays}`],
          [toTarget > 0 ? 'Still to target' : 'Target', toTarget > 0 ? ui.money(toTarget) : 'Reached, hold it', toTarget > 0 ? '' : 'up']]),
      ['Fired at (DD)', run.floor !== prevFloor ? `${ui.money(prevFloor)} → ${ui.money(run.floor)}` : ui.money(run.floor)],
      ...(f ? [] : [['Days left', String(RULES.evalDays - result.day)]]),
      ...achRows(earned),
    ])}
    <button class="cta" data-action="next">${draftOffer(S.run).length ? 'Pick an edge' : 'Next day'}</button>
    ${REVIEW}
  `, { next: () => afterDraft(openDay) });
}

// ---------- end-of-day review ----------

const REVIEW = '<button class="cta ghost small" data-action="review">Review the day</button>';

// A quiet link to the studio's tip page, on the cards that end a run (fired,
// not funded, the Daily's result). It opens in a new tab and has no
// data-action, so the card behind it stays as it was.
const SUPPORT = `<a class="hub support" href="${ui.esc(STUDIO.supportUrl)}" target="_blank" rel="noopener">${ui.esc(STUDIO.supportLabel)}</a>`;

/** A results card with a "Review the day" button that comes back to it. */
function resultCard(html, actions, opts) {
  const show = () => ui.showCard(html, { ...actions, review: () => reviewDay(show) }, opts);
  showResult(show);
}

/** Hide the card and show the day's chart with every trade and its P&L marked. */
function reviewDay(back) {
  S.review = true;
  ui.hideCard();
  render();
  ui.showReview(() => { S.review = false; render(); back(); });
}

function fire(rule) {
  S.phase = 'over';
  S.saved = false;
  clearRun(saveKey());
  ui.setBell(null);
  ui.setTradingEnabled(false);
  ui.shake();
  fx.screenFlash('fired');
  fx.buzz([60, 40, 140]);
  sfx.fired();
  duck(1.8);
  setScene('menu');
  S.holdCard = FEEL.firedHoldMs;
  render();
  fx.danger(false);
  const t = RULE_TEXT[rule];
  ui.flashDenied(t.name.toUpperCase(), FEEL.firedHoldMs + 400); // the rule that broke, on the desk
  fx.setBackdrop(STUDIO.firedBackdrop, { tod: false, props: false }); // the edges go in the box
  const snap = snapshot(S.run, S.day, mark(), RULES);
  an.track('fired', { tier: S.run.tier, day: S.run.day, rule, daily: !!S.run.daily, funded: !!S.run.funded });
  if (S.run.daily) return dailyOver({ pnl: snap.equity - S.day.startBalance, fired: true, rule });
  const lesson = firedLesson(rule, S.day, mark(), RULES, { news: S.market.news, ticksPerCandle: SESSION.ticksPerCandle });
  const rep = award('fired');
  const f = S.run.funded;
  resultCard(`
    <div class="eyebrow">${f ? `Funded · Week ${f.week}` : `Day ${S.run.day}`} · ${ui.clockText(minuteNow())}</div>
    <h1 class="fired stamp">You're fired.</h1>
    <div class="rule-name">${ui.esc(t.name)}</div>
    <p>${ui.esc(t.detail(RULES))}</p>
    <p class="lesson">${ui.esc(lesson)}</p>
    ${careerNote()}
    ${ui.rows([
      ['Equity at the time', ui.money(snap.equity)],
      ['Day P&L', ui.signed(snap.dayPnl).text, ui.signed(snap.dayPnl).cls],
      ...(f
        ? [['Paid out this career', ui.money(f.paid), f.paid ? 'up' : ''], ['Weeks closed', String(f.weeks.length)]]
        : [['Days survived', String(S.run.day - 1)]]),
      ...repRows(rep),
    ])}
    <button class="cta" data-action="again">New eval</button>
    <button class="cta ghost" data-action="shop">Perk shop</button>
    ${REVIEW}
    ${SUPPORT}
  `, { again: newCareer, shop: () => shop(newCareer) });
}

function evalOver(rule, earned = []) {
  sfx.fired();
  const t = RULE_TEXT[rule];
  const rep = award('notFunded');
  resultCard(`
    <div class="eyebrow">Eval over</div>
    <h1 class="fired stamp">Not funded.</h1>
    <div class="rule-name">${ui.esc(t.name)}</div>
    <p>${ui.esc(t.detail(RULES))}</p>
    ${careerNote()}
    ${ui.rows([
      ['Final balance', ui.money(S.run.balance)],
      ['Total P&L', ui.signed(S.run.balance - RULES.startBalance).text, ui.signed(S.run.balance - RULES.startBalance).cls],
      ['Trading days counted', `${S.run.daysCounted} of ${RULES.minTradingDays}`],
      ...repRows(rep),
      ...achRows(earned),
    ])}
    <button class="cta" data-action="again">New eval</button>
    <button class="cta ghost" data-action="shop">Perk shop</button>
    ${REVIEW}
    ${SUPPORT}
  `, { again: newCareer, shop: () => shop(newCareer) });
}

function careerNote() {
  return S.run.tier !== 'tier1' ? '<p style="font-size:3.2cqw">You start again at Tier 1. You keep your Rep and perks and lose your edges.</p>' : '';
}

function passed(earnedDay = []) {
  sfx.pass();
  fx.screenFlash('pass');
  fx.buzz([20, 30, 20, 30, 60]);
  const r = S.run;
  const rep = award('pass');
  const earned = [...earnedDay, ...earn({ kind: 'pass', tier: r.tier, history: r.history, mandates: r.mandates })];
  if (RULES.fundedBackdrop) fx.setBackdrop(RULES.fundedBackdrop, { tod: false, props: false });
  if (RULES.next) return promoted(r, rep, earned);
  goFunded(r, rep, earned);
}

/** Passed the top tier: the career goes on as a funded account with weekly payouts. */
function goFunded(r, rep, earned) {
  const t = tierOf(r);
  const from = RULES;
  S.run = openDraft({ ...startFunded(r, t), unlocked: unlockedOf(meta), careerDays: (r.careerDays || 0) + r.history.length });
  persist(true);
  resultCard(`
    <div class="eyebrow">Eval passed · funded</div>
    <h1 class="stamp">Funded</h1>
    <p>You passed ${ui.esc(from.name)} in ${r.history.length} days. The firm gives you a live ${ui.money(t.startBalance)} account and the window seat.</p>
    <p style="font-size:3.2cqw">There's no target now. Every ${FUNDED.weekDays} days you keep ${Math.round(FUNDED.split * 100)}% of the profit, or ${Math.round(FUNDED.bonusSplit * 100)}% if the week made ${ui.money(FUNDED.bonusAt)}, and the account resets. Break a rule and you're still out.</p>
    ${ui.rows([
      ['Final balance', ui.money(r.balance)],
      ['Total P&L', ui.signed(r.balance - from.startBalance).text, 'up'],
      ...repRows(rep),
      ...achRows(earned),
    ])}
    <button class="cta" data-action="go">Start week 1</button>
    ${REVIEW}
  `, { go: () => { applyRunRules(); S.sizeIndex = RULES.defaultSizeIndex; afterDraft(openDay); } });
}

/** A funded week's own P&L, and the loss it started with, if any. */
function weekRows(label, pnl, profit) {
  const row = (name, v) => [name, ui.signed(v).text, ui.signed(v).cls];
  return Math.round(profit - pnl) ? [row(label, pnl), row('Carried from before', profit - pnl)] : [row(label, pnl)];
}

/** A funded week closed: pay out (or not), bank the Rep, and carry on. */
function payout(week, result, earnedDay = []) {
  const r = S.run; // already the next week
  r.careerDays = (r.careerDays || 0) + week.days.length;
  const rep = Math.round((Math.floor(week.paid / FUNDED.repPerDollars) + REPUTATION.perDaySurvived * week.days.length) * repMultiplier(r));
  const stats = recordPayout(meta.stats, week.paid, r.funded.paid);
  meta = { ...meta, rep: meta.rep + rep, stats: { ...stats, repEarned: stats.repEarned + rep } };
  keepMeta(meta);
  const earned = [...earnedDay, ...earn({ kind: 'payout', paid: week.paid, careerPaid: r.funded.paid })];
  persist(true);
  if (week.paid) { sfx.pass(); fx.screenFlash('pass'); fx.buzz([20, 30, 60]); }
  if (rep > 0) setTimeout(sfx.rep, 1200);
  const day = ui.signed(result.pnl);
  resultCard(`
    <div class="eyebrow">Funded · Week ${week.week} closed</div>
    <h2 class="stamp ${week.paid ? 'up' : 'down'}">${week.paid ? `Paid ${ui.money(week.paid)}` : 'No payout'}</h2>
    <p>${week.paid
    ? `You keep ${Math.round(week.split * 100)}% of the ${week.carried ? 'account' : 'week'}'s ${ui.money(week.profit)}. The account resets to ${ui.money(RULES.startBalance)}.`
    : week.pnl > 0 ? `A green week, but the account is still ${ui.money(-week.profit)} down from before. That carries over.`
      : week.pnl < 0 ? 'No pay for a red week, and the loss carries over.' : 'No profit this week, so there is nothing to pay out.'}</p>
    ${ui.rows([
      ...(result.refund ? [['Insurance refund', `+${ui.money(result.refund)}`, 'up']] : []),
      ['Last day', day.text, day.cls],
      ...weekRows('Week P&L', week.pnl, week.profit),
      ['Paid out this career', ui.money(r.funded.paid), r.funded.paid ? 'up' : ''],
      ['Reputation earned', `+${rep}`, 'up'],
      ['Reputation banked', String(meta.rep)],
      ...achRows(earned),
    ])}
    <button class="cta" data-action="next">${draftOffer(S.run).length ? 'Pick an edge' : `Start week ${r.funded.week}`}</button>
    ${REVIEW}
  `, { next: () => afterDraft(openDay) });
}

/** Passed a tier with another above it: the career moves up. Saved straight
 * away, so a reload continues at the new tier's first day. */
function promoted(r, rep, earned = []) {
  const next = TIERS[RULES.next];
  const perks = r.perks;
  const from = RULES;
  S.run = openDraft(newRun(next, undefined, perks, { edges: r.edges, mandates: r.mandates, rewinds: r.rewinds }));
  S.run.careerDays = (r.careerDays || 0) + r.history.length; // for the longest-career stat
  S.run.unlocked = unlockedOf(meta); // a pass can unlock new edges for the drafts up there
  persist(true);
  resultCard(`
    <div class="eyebrow">Eval passed · promoted</div>
    <h1 class="stamp">Funded</h1>
    <p>You passed ${ui.esc(from.name)} in ${r.history.length} days. Next desk: <b>${ui.esc(next.name)}</b>.</p>
    ${ui.rows([
      ['Final balance', ui.money(r.balance)],
      ['Total P&L', ui.signed(r.balance - from.startBalance).text, 'up'],
      ['Next account', ui.money(next.startBalance)],
      ['Next target', `+${ui.money(next.profitTarget)}`],
      ...repRows(rep),
      ...achRows(earned),
    ])}
    <button class="cta" data-action="go">Start ${ui.esc(next.short)}</button>
    ${REVIEW}
    <div class="fine">Your edges come with you. If you get fired, you start again at Tier 1.</div>
  `, { go: () => { applyRunRules(); S.sizeIndex = RULES.defaultSizeIndex; afterDraft(openDay); } });
}

// ---------- reputation and perks ----------

/** Bank Rep for a finished eval ('pass', 'fired' or 'notFunded') and count it in the stats. */
function award(outcome) {
  freshMeta();
  const passedEval = outcome === 'pass';
  const rep = reputationFor(S.run.history, passedEval, undefined, repMultiplier(S.run));
  // A funded account isn't an eval: its firing ends the career but isn't counted as a failed eval.
  let stats = S.run.funded ? { ...meta.stats, repEarned: meta.stats.repEarned + rep.total } : recordEval(meta.stats, S.run.tier, outcome, rep.total);
  // The career ends unless a pass carries it on (promoted, or funded at the top); its days run across both.
  if (!passedEval) stats = recordCareer(stats, (S.run.careerDays || 0) + S.run.history.length);
  meta = { ...meta, rep: meta.rep + rep.total, runs: meta.runs + 1, passes: meta.passes + (passedEval ? 1 : 0), stats };
  keepMeta(meta);
  if (rep.total > 0) setTimeout(sfx.rep, 1200);
  return rep;
}

/** Grant the achievements an event earns; returns their ids (for the card). */
function earn(ev) {
  const ids = achievementsFor(freshMeta(), ev);
  if (!ids.length) return [];
  meta = grantAchievements(meta, ids, dateKey());
  keepMeta(meta);
  setTimeout(sfx.rare, 900);
  return ids;
}

function achRows(ids = []) {
  return ids.map((id) => {
    const a = ACHIEVEMENTS.find((x) => x.id === id);
    const e = a.unlocks && edgeById(a.unlocks);
    return ['Achievement ★', `${a.name}${e ? ` · unlocks ${e.name}` : ''}`, 'up'];
  });
}

function bumpStats(fn) {
  freshMeta();
  meta = { ...meta, stats: fn(meta.stats) };
  keepMeta(meta);
}

function repRows(rep) {
  return [
    ...(rep.mult !== 1 ? [['Rep bonus', `x${rep.mult.toFixed(2)} (+${rep.parts.bonus})`, 'up']] : []),
    ['Reputation earned', `+${rep.total}`, 'up'],
    ['Reputation banked', String(meta.rep)],
  ];
}

function shop(back) {
  const list = PERKS.map((p) => {
    const owned = meta.owned.includes(p.id);
    const label = owned ? 'Owned' : `${p.cost} Rep`;
    return `<div class="perk"><h3>${ui.esc(p.name)}</h3><p>${ui.esc(p.desc)}</p>
      <button class="buy" data-action="buy_${p.id}" ${owned || !canBuy(meta, p.id) ? 'disabled' : ''}>${label}</button></div>`;
  }).join('');
  const actions = { back };
  for (const p of PERKS) actions['buy_' + p.id] = () => { meta = buyPerk(freshMeta(), p.id); keepMeta(meta); sfx.purchase(); shop(back); };
  ui.showCard(`
    <div class="eyebrow">Perk shop</div>
    <h2>You have <span class="rep">${meta.rep} Rep</span></h2>
    <p style="font-size:3.2cqw">Perks are yours for good, starting with your next new career. Moving up a tier doesn't count as one. You earn Rep for every day you survive, fired or not.</p>
    ${list}
    <button class="cta" data-action="back" style="margin-top:4cqw">Done</button>
  `, actions);
}

// ---------- career stats ----------

function statsCard(back) {
  const st = meta.stats;
  const short = (id) => (TIERS[id] ? TIERS[id].short : 'None yet');
  const fav = favouriteEdge(st);
  const best = st.bestDay && st.bestDay.pnl > 0 ? st.bestDay : null; // a green day, or none yet
  const evals = st.passed.tier1 + st.passed.tier2 + st.passed.tier3 + st.fired + st.notFunded;
  ui.showCard(`
    <div class="eyebrow">Career stats</div>
    <h2>${ui.esc(st.careers)} career${st.careers === 1 ? '' : 's'}</h2>
    ${ui.rows([
      ['Evals played', String(evals)],
      [`Passed · ${short('tier1')}`, String(st.passed.tier1), st.passed.tier1 ? 'up' : ''],
      [`Passed · ${short('tier2')}`, String(st.passed.tier2), st.passed.tier2 ? 'up' : ''],
      [`Passed · ${short('tier3')}`, String(st.passed.tier3), st.passed.tier3 ? 'up' : ''],
      ['Fired', String(st.fired), st.fired ? 'down' : ''],
      ['Not funded (out of days)', String(st.notFunded)],
      ['Highest tier reached', short(st.topTier)],
      ['Days traded', st.days ? `${st.days} · ${Math.round(100 * st.greenDays / st.days)}% green` : '0'],
      ['Best day', best ? `${ui.signed(best.pnl).text} · ${short(best.tier)}` : 'None yet', best ? 'up' : ''],
      ['Longest career', `${st.longestCareer} day${st.longestCareer === 1 ? '' : 's'}`],
      ['Favourite edge', fav && edgeById(fav.id) ? `${edgeById(fav.id).name} · ${fav.n}×` : 'None yet'],
      ['Payouts', st.payouts ? `${st.payouts} · ${ui.money(st.paidTotal)}` : '0', st.payouts ? 'up' : ''],
      ['Best funded career', st.bestPaid ? ui.money(st.bestPaid) : 'None yet', st.bestPaid ? 'up' : ''],
      ['Best Daily', st.bestDaily ? `${ui.signed(st.bestDaily.pnl).text} · #${st.bestDaily.n}` : 'None yet', st.bestDaily ? ui.signed(st.bestDaily.pnl).cls : ''],
      ['Reputation earned', String(st.repEarned)],
    ])}
    ${st.partial ? '<div class="fine">Careers from before v0.9.0.3 aren\'t counted.</div>' : ''}
    <button class="cta" data-action="ach" style="margin-top:4cqw">Achievements · ${Object.keys(meta.ach || {}).length} of ${ACHIEVEMENTS.length}</button>
    ${passportSupported() && makeStamp(meta) ? '<button class="cta ghost" data-action="passport" style="border-color:#D97757">Add to Longlight Passport</button><div class="fine">Opens longlight.games in a new tab and stamps these numbers there.</div>' : ''}
    <button class="cta ghost" data-action="back">Done</button>
  `, {
    back,
    ach: () => achievementsCard(() => statsCard(back)),
    // Opened straight from the tap (a browser only allows a new tab from one), then the card is drawn again for another tap.
    passport: () => { openStamp(meta); statsCard(back); },
  });
}

function achievementsCard(back) {
  const have = meta.ach || {};
  const list = ACHIEVEMENTS.map((a) => {
    const got = have[a.id];
    const e = a.unlocks && edgeById(a.unlocks);
    return `<div class="perk ach${got ? ' got' : ''}"><h3>${got ? '★ ' : '☆ '}${ui.esc(a.name)}${e ? ` <span class="tag">UNLOCKS ${ui.esc(e.name.toUpperCase())}</span>` : ''}</h3>
      <p>${ui.esc(a.desc)}${got ? ` Earned ${ui.esc(got)}.` : ''}</p></div>`;
  }).join('');
  ui.showCard(`
    <div class="eyebrow">Achievements</div>
    <h2>${Object.keys(have).length} of ${ACHIEVEMENTS.length}</h2>
    <p style="font-size:3.2cqw">Some of these unlock new edges.</p>
    ${list}
    <button class="cta" data-action="back" style="margin-top:4cqw">Done</button>
  `, { back });
}


// ---------- Daily Challenge ----------

/** Today's challenge card: its tier and fixed edges, or the score if it's played. */
function dailyCard(ch, note = '') {
  const done = meta.daily?.[ch.key];
  const t = TIERS[ch.tier];
  const edges = ch.edges.map((id) => {
    const e = edgeById(id);
    return `<div class="perk edge"><img class="edge-art" src="${EDGE_PROPS.cards}/${id}.webp" alt=""><h3>${ui.esc(e.name)}</h3><p>${ui.esc(e.desc)}</p></div>`;
  }).join('');
  const sc = done && ui.signed(done.pnl);
  ui.showCard(`
    <div class="eyebrow">Daily Challenge #${ch.n}</div>
    <h2>${ui.esc(t.name)}</h2>
    <p>Everyone gets the same market today. Par is <b>+${ui.money(ch.par)}</b>.${done ? '' : ' Only your first try counts.'}</p>
    ${done ? ui.rows([
    ['Your score', done.fired ? `Fired · ${sc.text}` : sc.text, done.fired ? 'down' : sc.cls],
    ['Par', done.pnl >= done.par && !done.fired ? 'Made it ✓' : `+${ui.money(done.par)}`, done.pnl >= done.par && !done.fired ? 'up' : ''],
    ['Streak', `${streak(meta.daily, ch.key)} day${streak(meta.daily, ch.key) === 1 ? '' : 's'}`],
  ]) : ''}
    <div class="eyebrow" style="margin-top:3cqw">Today's edges</div>
    ${edges}
    ${done
    ? `<button class="cta" data-action="share">${note || 'Share your result'}</button>
    <button class="cta ghost" data-action="practice">Practice today's day</button>`
    : '<button class="cta" data-action="go">Start the challenge</button>'}
    <button class="cta ghost small" data-action="back">Back</button>
    <div class="fine">No perks or mandates. A new one at midnight.</div>
  `, {
    go: () => { an.track('game_started', { how: 'daily', first: firstVisit() }); intro(() => startDaily(ch, false)); },
    practice: () => { an.track('game_started', { how: 'daily_practice', first: firstVisit() }); intro(() => startDaily(ch, true)); },
    share: () => shareDaily(ch.key, (msg) => dailyCard(ch, msg)),
    back: title,
  });
}

/** Shown instead of the Daily when the phone's date is before Daily #1. */
function dailyEarlyCard() {
  const first = new Date(`${DAILY.epoch}T12:00:00`).toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric' });
  ui.showCard(`
    <div class="eyebrow">Daily Challenge</div>
    <h2>Check your phone's date</h2>
    <p>The first Daily Challenge was on ${ui.esc(first)}. Your phone thinks it's earlier than that. Fix the date in its settings and come back.</p>
    <button class="cta" data-action="back">Back</button>
  `, { back: title }, { clear: true });
}

function startDaily(ch, practice) {
  if (behind(DAILY_KEY) || behind(SAVE_KEYS.meta) || (!practice && dateKey() !== ch.key)) { freshMeta(); return title(); }
  clearRun(DAILY_KEY);
  endTutorial();
  const run = newRun(TIERS[ch.tier], ch.seed, [], { edges: ch.edges, rewinds: ch.edges.includes('rewind') ? edgeById('rewind').uses : 0 });
  S.run = { ...run, unlocked: null, daily: { key: ch.key, n: ch.n, par: ch.par, practice: !!practice } };
  applyRunRules();
  S.sizeIndex = RULES.defaultSizeIndex;
  openDay();
}

/** The Daily ended (bell or firing). A first try is scored; practice isn't. */
function dailyOver(o, earnedDay = []) {
  const r = S.run;
  freshMeta();
  const d = r.daily;
  const trades = (S.day.fills || []).filter((f) => Math.round(f.pnl)).map((f) => Math.sign(f.pnl));
  const rec = { n: d.n, tier: r.tier, pnl: Math.round(o.pnl), fired: !!o.fired, rule: o.fired ? RULE_TEXT[o.rule].name : '', par: d.par, trades };
  const scored = !d.practice && !meta.daily?.[d.key];
  let rep = 0;
  let earned = earnedDay;
  if (scored) {
    rep = dailyRep(rec.fired ? Math.min(0, rec.pnl) : rec.pnl);
    const daily = trimPlayed({ ...(meta.daily || {}), [d.key]: rec });
    const stats = recordDaily(meta.stats, rec);
    meta = { ...meta, daily, rep: meta.rep + rep, stats: { ...stats, repEarned: stats.repEarned + rep } };
    keepMeta(meta);
    earned = [...earned, ...earn({ kind: 'daily', played: Object.keys(daily).length, streak: streak(daily, d.key) })];
    if (rep > 0) setTimeout(sfx.rep, 1200);
  }
  if (!rec.fired) (rec.pnl >= rec.par ? sfx.pass : () => {})();
  const ch = challengeFor(d.key);
  const show = (note = '') => {
    const pnl = ui.signed(rec.pnl);
    ui.showCard(`
      <div class="eyebrow">Daily #${d.n} · ${ui.esc(tierOf(r).short)}${d.practice ? ' · Practice' : ''}</div>
      ${rec.fired ? `<h1 class="fired stamp">Fired.</h1><div class="rule-name">${ui.esc(rec.rule)}</div>` : `<h2 class="stamp ${pnl.cls}">${pnl.text}</h2>`}
      ${ui.rows([
      ...(rec.fired ? [['Day P&L', pnl.text, pnl.cls]] : []),
      ['Par', !rec.fired && rec.pnl >= rec.par ? `+${ui.money(rec.par)} ✓` : `+${ui.money(rec.par)}`, !rec.fired && rec.pnl >= rec.par ? 'up' : ''],
      ['Trades closed', rec.trades.length ? `${rec.trades.filter((x) => x > 0).length} ▲ · ${rec.trades.filter((x) => x < 0).length} ▼` : 'None'],
      ...(scored
        ? [['Streak', `${streak(meta.daily, d.key)} day${streak(meta.daily, d.key) === 1 ? '' : 's'}`], ['Reputation earned', `+${rep}`, 'up'], ['Reputation banked', String(meta.rep)]]
        : [['Scored', d.practice ? 'No, practice' : 'Already scored today']]),
      ...achRows(earned),
    ])}
      ${meta.daily?.[d.key] ? `<button class="cta" data-action="share">${note || (scored ? 'Share your result' : 'Share your scored try')}</button>` : ''}
      ${REVIEW}
      <button class="cta ghost" data-action="practice">Practice again</button>
      <button class="cta ghost small" data-action="back">Back to the title</button>
      ${SUPPORT}
    `, {
      share: () => shareDaily(d.key, show),
      review: () => reviewDay(() => show(note)),
      practice: () => startDaily(ch, true),
      back: title,
    });
  };
  showResult(show);
}

/** Share a scored Daily: the share sheet where there is one, else the clipboard. */
async function shareDaily(key, done) {
  const rec = meta.daily?.[key];
  if (!rec) return done('Nothing to share yet');
  const text = shareText({ ...rec, streak: streak(meta.daily, key) });
  try {
    if (navigator.share) { await navigator.share({ text }); return done('Shared ✓'); }
  } catch (e) {
    if (e && e.name === 'AbortError') return done('');
  }
  try {
    await navigator.clipboard.writeText(text);
    done('Copied to clipboard ✓');
  } catch {
    done('Couldn\'t copy. Try again');
  }
}

// ---------- guides ----------

const TRADING_MINUTES_PER_YEAR = 252 * 390;

/** `rules`: the day about to be played, so the figures match its day card. Left out, the tier's plain ones. */
function guideHtml(kind, rules = null) {
  const goal = (t) => `${rules && S.run.daily ? 'Par' : 'Target'} +${ui.money(t.profitTarget)}`;
  if (kind === 'futures') {
    const t = rules || TIER2;
    const c = t.contract;
    const mid = (c.priceMin + c.priceMax) / 2;
    const pts = t.dailyLossLimit / (c.pointValue * t.maxContracts);
    return `
      <div class="eyebrow">New desk · futures</div>
      <h2>${ui.esc(t.name)}</h2>
      <p>You trade whole <b>contracts</b> of ${ui.esc(c.symbol)}, a made-up index future priced near ${mid.toLocaleString('en-US')}.</p>
      ${ui.rows([
    ['Smallest move (a tick)', `${c.tickSize.toFixed(2)} = $${c.tickValue.toFixed(2)} a contract`],
    ['A 1-point move', `$${c.pointValue} a contract`],
    [`At MAX (${t.maxContracts} contracts)`, `$${(c.pointValue * t.maxContracts).toLocaleString('en-US')} a point`],
    ['Daily loss limit', ui.money(-t.dailyLossLimit)],
  ])}
      <p><b>Worked example.</b> At MAX, ${pts.toFixed(1)} points against you (about ${(100 * pts / mid).toFixed(1)}% of the price) uses the whole daily limit. At 1 contract it takes ${Math.round(t.dailyLossLimit / c.pointValue)} points.</p>
      <p style="font-size:3.2cqw">${goal(t)}, fired if you fall ${ui.money(t.trailingDrawdown)} from your best close (DD), flat by the bell. Trade one contract until you know how it moves.</p>`;
  }
  if (kind === 'options') {
    const t = rules || TIER3;
    const o = t.option;
    const iv = (o.ivMin + o.ivMax) / 2 * (o.ivScale || 1);
    const yr = TRADING_MINUTES_PER_YEAR;
    const open = bs(100, 100, 390 / yr, iv * o.ivPumpAtOpen).call;
    const n = Math.max(1, Math.floor(o.premiumBudget / (open * o.multiplier)));
    const up = bs(102, 100, 195 / yr, iv * (o.ivPumpAtOpen + o.ivEarningsPump) / 2).call;
    const late = bs(100, 100, 30 / yr, iv * o.ivCrush).call;
    const pct = (v) => `${v >= open ? '▲ +' : '▼ −'}${Math.abs(Math.round((v / open - 1) * 100))}%`;
    return `
      <div class="eyebrow">New desk · options</div>
      <h2>${ui.esc(t.name)}</h2>
      <p>Tap <b>CALL</b> if you think the stock rises, <b>PUT</b> if it falls. One contract covers ${o.multiplier} shares. The most you can lose is what you paid.</p>
      ${ui.rows([
    ['$100 stock: a 100 call at the open', `$${open.toFixed(2)} · ${ui.money(open * o.multiplier)} a contract`],
    [`MAX (${ui.money(o.premiumBudget)} budget) buys`, `${n} contracts`],
    ['Stock +2% by noon', `about $${up.toFixed(2)} · ${pct(up)}`, 'up'],
    ['Stock flat at 15:30, after earnings', `about $${late.toFixed(2)} · ${pct(late)}`, 'down'],
  ])}
      <p><b>Why.</b> A contract loses value as the day runs. It gets dearer before earnings and drops the moment they land, even if you called the direction.</p>
      <p style="font-size:3.2cqw">${goal(t)}, daily limit ${ui.money(-t.dailyLossLimit)}. At MAX, one wrong call can break it.</p>`;
  }
  const T = DAY_TYPES.types;
  return `
    <div class="eyebrow">Guide · day types</div>
    <h2>Some days are different</h2>
    <p>About 1 day in ${Math.round(1 / DAY_TYPES.chance)} is one of these. You'll see which before the open.</p>
    ${ui.rows([
    [T.gap.name, 'Jumps overnight, wild first hour'],
    [T.fed.name, 'Quiet, then one huge move at 14:00 (earnings on options)'],
    [T.trend.name, 'One direction all day, smaller news'],
    [T.halt.name, `News stops trading for ${T.halt.candles * SESSION.candleMinutes} min, then it jumps again`],
  ])}`;
}

/** A guide card (first time at a new desk, or replayed from the title). */
function guideCard(kind, next, label = 'Got it', rules = null) {
  ui.showCard(`${guideHtml(kind, rules)}<button class="cta" data-action="next" style="margin-top:3cqw">${ui.esc(label)}</button>`, { next });
}

function guidesCard(back, { midDay = false } = {}) {
  // Mid-day (from the pause card) the training day would replace the day in hand, so it isn't offered.
  ui.showCard(`
    <div class="eyebrow">Guides</div>
    <h2>How the desks work</h2>
    ${midDay ? '' : '<button class="cta ghost" data-action="tut">Training day (Tier 1)</button>'}
    <button class="cta ghost" data-action="fut">Futures (Tier 2)</button>
    <button class="cta ghost" data-action="opt">Options (Tier 3)</button>
    <button class="cta ghost" data-action="days">Day types</button>
    <button class="cta small" data-action="back" style="margin-top:3cqw">Back</button>
  `, {
    tut: () => intro(startTutorial),
    fut: () => guideCard('futures', () => guidesCard(back, { midDay }), 'Back'),
    opt: () => guideCard('options', () => guidesCard(back, { midDay }), 'Back'),
    days: () => guideCard('days', () => guidesCard(back, { midDay }), 'Back'),
    back,
  });
}

// ---------- tutorial ----------

function startTutorial() {
  S.run = newRun(TIER1, TUTORIAL.seed, []);
  S.day = newDay(S.run, TIER1);
  S.market = generateDay({ seed: TUTORIAL.seed, script: TUTORIAL.script });
  S.elapsed = 0;
  S.revealed = new Set();
  S.wired = new Set();
  S.lastWarnSec = null;
  S.sizeIndex = 0;
  S.tutorial = createTutorial({
    hold: (h) => { S.hold = h; },
    allow: (list) => { S.allow = list; },
    seekCandle: (c) => seekTo(c * SESSION.ticksPerCandle * TICK_MS),
    seekBellWindow: () => seekTo(DAY_MS - SESSION.bellWarningSeconds * 1000 - 400),
    after: (ms, fn) => { S.later = { at: S.elapsed + ms, fn }; },
    finish: closingBell,
    coach: (target, html, onNext, keepClear) => ui.showCoach(target, html, onNext, keepClear),
    hideCoach: () => ui.hideCoach(),
  });
  useRules(TIER1); // after S.run and S.tutorial, so the last career's props and rain don't carry over
  ui.hideCard();
  ui.hideNews();
  ui.setBell(null);
  ui.setPaused(false);
  S.day.tick = -1;
  processTick(0);
  S.phase = 'running';
  S.prevNow = null;
  ui.setTradingEnabled(true);
  setScene('day');
  render();
  S.tutorial.start();
}

function endTutorial() {
  S.tutorial?.stop();
  S.tutorial = null;
  S.hold = false;
  S.allow = null;
  S.later = null;
}

function finishTutorial(heldAtBell) {
  endTutorial();
  meta = { ...freshMeta(), tutorialDone: true };
  keepMeta(meta);
  const saved = loadRun(); // a replay with a career saved: go back to it, never wipe it
  const pnl = ui.signed(S.day.realized);
  showResult(() => ui.showCard(`
    <div class="eyebrow">Training done</div>
    <h2>${heldAtBell ? 'That would be a firing.' : 'Flat at the bell. Good.'}</h2>
    <p>${heldAtBell ? 'You held through the bell. In a real eval that ends your run on the spot.' : `You banked <b class="${pnl.cls}">${pnl.text}</b>. That's the job: catch a move, get out, and never hold past 16:00.`}</p>
    ${saved
    ? `<p>Your career is saved where you left it.</p>
    <button class="cta" data-action="back">Back to the title</button>`
    : `<p>Now the real thing. You have five days to make <b>+${ui.money(TIER1.profitTarget)}</b>, and you must trade on at least <b>${TIER1.minTradingDays}</b> of them. Lose ${ui.money(TIER1.dailyLossLimit)} in one day and you're fired.</p>
    <button class="cta" data-action="go">Start your eval</button>`}
  `, { go: () => startRun(), back: title }));
}

// ---------- boot ----------

function loadImage(src) {
  return new Promise((res) => {
    const img = new Image();
    img.onload = img.onerror = () => (img.decode ? img.decode().catch(() => {}).then(res) : res());
    img.src = src;
  });
}

const AUDIO_LABEL = { all: 'Sound: music + effects', sfx: 'Sound: effects only', off: 'Sound: off' };

// ---------- menus: the shared Longlight layout (0.12.1.0) ----------
// Kelbo, 8 December 2026: the same pause and settings layout in every Longlight
// game, each keeping its own look. The pause card: Resume, a Sound switch, then
// Saves, Settings and Guides as rows, Quit to title and Support Longlight. Settings:
// a Saves block on top (On this phone, Backup code, Cloud backup, each with its
// state, and how many places the career is kept), then folds Sound, Controls,
// Help and about, one open at a time (Funded has no display or game settings to
// fold). Nothing new is stored: the sound mode is the same funded.audio.v1.

const AUDIO_CHOICES = [['all', 'Music + effects'], ['sfx', 'Effects only'], ['off', 'Off']];
let pauseUp = false;   // the pause card is showing (Resume or the P key closes it)
let openFold = null;   // the one open fold in Settings

function setAudioMode(m) { for (let i = 0; i < 3 && audioMode() !== m; i++) cycleAudioMode(); }

/** How many places the career is kept: this phone, plus the cloud once a copy has gone up. */
function savesPlaces() {
  const c = cloud.state;
  return (savingFails() ? 0 : 1) + (c.on && c.code && c.last && !cloud.error ? 1 : 0);
}

const savesBadge = (n) => (savingFails() ? 'Not saving' : n > 1 ? `Safe in ${n} places` : 'Only on this phone');
const NOT_SAVING = 'This browser isn’t letting the game save. Its storage is full or blocked.';

function savesBlock() {
  const c = cloud.state;
  const n = savesPlaces();
  const ok = c.on && !cloud.error;
  const row = (action, name, state, warn = false) =>
    `<button class="mrow" data-action="${action}"><span><b>${name}</b><small${warn ? ' class="mwarn"' : ''}>${ui.esc(state)}</small></span></button>`;
  return `<div class="msaves"><div class="mhd"><b>Saves</b><span class="mbadge ${n > 1 ? 'ok' : 'warn'}">${savesBadge(n)}</span></div>
    ${row('svPhone', 'On this phone', savingFails() ? NOT_SAVING : `${savesWhere()} · saves as you play`, savingFails())}
    ${row('svCode', 'Backup code', 'Copy it or save it as a file')}
    ${row('svCloud', 'Cloud backup', c.on ? cloud.status() : 'Off · keeps a free copy online', !ok)}</div>`;
}

/** Settings, Help and about: the Play counts switch (js/analytics.js). On by default; hidden on itch. */
function playCountsBlock() {
  if (an.itch()) return '';
  const on = an.pref() !== 'off';
  const b = (k, name, sel) => `<button class="cta ${sel ? '' : 'ghost'} small" role="radio" aria-checked="${sel}" data-action="an_${k}">${name}</button>`;
  return `<div class="eyebrow" style="margin-top:3cqw">Play counts</div>
      <div class="cta-row" role="radiogroup" aria-label="Play counts">${b('on', 'On', on)}${b('off', 'Off', !on)}</div>
      <p class="fine">Counts which parts of the game get played. No cookies, nothing about who you are, and never your save, codes or anything you type. <a href="https://longlight.games/privacy.html" target="_blank" rel="noopener">Privacy</a></p>`;
}

function settingsCard(back) {
  pauseUp = false;
  const mode = audioMode();
  const fold = (id, name, sum, body) =>
    `<details class="mfold" data-fold="${id}"${openFold === id ? ' open' : ''}><summary><b>${name}</b><small>${ui.esc(sum)}</small></summary><div class="mfbody">${body}</div></details>`;
  const touch = matchMedia('(pointer: coarse)').matches;
  ui.showCard(`
    <div class="eyebrow">Settings</div>
    ${savesBlock()}
    ${fold('sound', 'Sound', AUDIO_CHOICES.find((a) => a[0] === mode)[1], `<div class="cta-row" role="radiogroup" aria-label="Sound">${AUDIO_CHOICES.map(([k, n]) =>
      `<button class="cta ${k === mode ? '' : 'ghost'} small" role="radio" aria-checked="${k === mode}" data-action="snd_${k}">${n}</button>`).join('')}</div>
      <p class="fine">Music plays on the title and between days.</p>`)}
    ${fold('controls', 'Controls', touch ? 'tap to trade' : 'B · S · F · 1–3 · P · M', `<p class="fine">Tap BUY, SELL and FLATTEN on the bottom monitor. With nothing held and a long wait ahead, FLATTEN turns into SKIP AHEAD, which runs the clock faster until just before the next headline. Pause is in the corner of the top one.</p>
      <p class="fine keys">Keyboard: B buy · S sell · F flatten · 1–3 size · P or Space pause · M sound.</p>`)}
    ${fold('help', 'Help and about', 'guides, the studio', `<button class="cta ghost" data-action="guides">Guides</button>
      <a class="hub" href="${ui.esc(STUDIO.hubUrl)}">${ui.esc(STUDIO.hubLabel)}</a>${playCountsBlock()}
      <p class="fine">Thanks to everyone who supports Longlight.${supporter.yes() ? '' : ` <a href="${ui.esc(SIGN_IN_URL)}" target="_blank" rel="noopener">Longlight Supporter? Sign in</a>`}</p>`)}
    ${SUPPORT}
    <div class="ver">Funded v${ui.esc(VERSION)} · © 2026 Kelbo / Longlight Interactive</div>
    <button class="cta ghost" data-action="back">Done</button>
  `, {
    back: () => { openFold = null; back(); },
    svPhone: () => savesCard(() => settingsCard(back)),
    svCode: () => savesCard(() => settingsCard(back), '', 'code'),
    svCloud: () => savesCard(() => settingsCard(back), '', 'cloud'),
    guides: () => guidesCard(() => settingsCard(back), { midDay: S.phase === 'paused' }),
    an_on: () => { an.set(true); openFold = 'help'; settingsCard(back); },
    an_off: () => { an.set(false); openFold = 'help'; settingsCard(back); },
    ...Object.fromEntries(AUDIO_CHOICES.map(([k]) => [`snd_${k}`, () => { setAudioMode(k); openFold = 'sound'; settingsCard(back); }])),
  });
}

/** The pause card: over the paused day, which stays saved where it stopped. */
function pauseCard() {
  if (S.phase === 'running') return ui.hideCard(); // back from a card that outlived the pause
  if (S.phase !== 'paused') return;
  pauseUp = true;
  const tier = S.tutorial ? 'Training day' : S.run ? (S.run.funded ? `Funded · week ${S.run.funded.week}` : `${tierOf(S.run).short} · day ${S.run.day}`) : '';
  const n = savesPlaces();
  ui.showCard(`
    <div class="eyebrow">Paused${tier ? ` · ${ui.esc(tier)}` : ''}</div>
    <h2>Paused</h2>
    <button class="cta" data-action="resume">Resume</button>
    <button class="cta ghost small" data-action="sound" aria-label="Sound, tap to change">${AUDIO_LABEL[audioMode()]}</button>
    <div class="mlist">
      <button class="mrow" data-action="saves"><span><b>Saves</b><small${n > 1 ? '' : ' class="mwarn"'}>${savesBadge(n)}</small></span></button>
      <button class="mrow" data-action="settings"><span><b>Settings</b><small>Sound, controls, help</small></span></button>
      <button class="mrow" data-action="guides"><span><b>Guides</b><small>Futures, options, day types</small></span></button>
    </div>
    <button class="cta ghost small" data-action="quit">Quit to title${S.tutorial ? '' : savingFails() ? ' · this day isn’t saved' : ' · the day waits for you'}</button>
    ${SUPPORT}
  `, {
    resume: () => resume(),
    sound: () => { cycleAudioMode(); pauseCard(); },
    saves: () => { pauseUp = false; savesCard(pauseCard); },
    settings: () => settingsCard(pauseCard),
    guides: () => { pauseUp = false; guidesCard(pauseCard, { midDay: true }); },
    quit: () => { pauseUp = false; title(); },
  });
}

// ---------- saves ----------

/**
 * The Saves card, off the title: what is on this phone, the backup code
 * (copy it, save it as a file, or paste one back) and cloud backup. A code or
 * a cloud copy is read through readCode (tidySave and tidyMeta) before
 * anything is written, and replacing what is here takes a second tap.
 */
function savesWhere(saved = loadRun()) {
  return saved
    ? (saved.run.funded ? `A funded account, week ${saved.run.funded.week}` : `A ${tierOf(saved.run).short} eval, day ${saved.run.day}`)
    : 'No eval in progress';
}

let savesNo = -1; // the Saves card's number while it is up (ui.cardNo)
function savesCard(back, note = '', part = '') {
  // Drawn again over itself: what was typed stays.
  const typed = ui.cardNo() === savesNo ? ['pasteCode', 'cloudFind'].map((id) => [id, document.getElementById(id)?.value]) : [];
  const c = cloud.state;
  const where = savesWhere();
  const code = backupNow();
  const newer = c.on && cloud.error === 'newer' && cloud.there ? { ...cloud.there, r: readCode(cloud.there.backup) } : null;
  ui.showCard(`
    <div class="eyebrow">Saves</div>
    <h2>On this phone</h2>
    <p>${ui.esc(where)} · <span class="rep">${meta.rep} Rep</span>. ${savingFails() ? NOT_SAVING : 'The game saves here as you play.'}</p>
    ${note ? `<p class="saves-note" role="status">${ui.esc(note)}</p>` : ''}
    <h3 class="saves-h" id="svCode">Backup code</h3>
    <p class="fine">Your whole game as one line of text. Paste it back on any device.</p>
    ${code ? `<textarea id="saveCode" class="savecode" rows="3" readonly spellcheck="false" aria-label="Your backup code">${ui.esc(code)}</textarea>
    <div class="cta-row"><button class="cta" data-action="copy">Copy</button><button class="cta ghost" data-action="file">Save file</button></div>` : '<p class="fine">Nothing to back up yet.</p>'}
    <textarea id="pasteCode" class="savecode" rows="2" spellcheck="false" autocomplete="off" placeholder="FND1:…" aria-label="Paste a backup code"></textarea>
    <div class="cta-row"><button class="cta ghost" data-action="restore">Restore this code</button><button class="cta ghost" data-action="pick">Pick a file</button></div>
    <input type="file" id="pickCode" accept=".txt,text/plain" hidden>
    <h3 class="saves-h" id="svCloud">Cloud backup <span class="fine" id="cloudStatus">${ui.esc(cloud.status())}</span></h3>
    <p class="fine" id="cloudInfo">${ui.esc(cloud.info())}</p>
    ${newer ? `${ui.rows([['Online', `${newer.r.ok ? gameLine(newer.r) : 'From a newer version of the game'}, ${ago(newer.savedAt)}`], ['This phone', gameLine({ run: loadRun(), meta })]])}
    <div class="cta-row">${newer.r.ok ? '<button class="cta" data-action="cloudGet">Get that game</button>' : ''}<button class="cta ghost" data-action="cloudKeep">Keep this phone’s</button></div>` : ''}
    <div class="cta-row" role="group" aria-label="Back up to the cloud">
      <button class="cta ${c.on ? '' : 'ghost'}" data-action="cloudOn" aria-pressed="${c.on}">On</button>
      <button class="cta ${c.on ? 'ghost' : ''}" data-action="cloudOff" aria-pressed="${!c.on}">Off</button>
    </div>
    ${c.code ? `<div class="cloudcode"><span class="fine">Your cloud code</span><b>${ui.esc(showCloudCode(c.code))}</b><button class="cta ghost small" data-action="cloudCopy">Copy</button></div>` : ''}
    ${c.on ? '<button class="cta ghost small" data-action="cloudNow">Back up now</button>' : ''}
    <p class="fine">On a new phone, type the cloud code from your other one.</p>
    <input id="cloudFind" class="savecode" placeholder="XXXX-XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Cloud code from your other phone">
    <button class="cta ghost" data-action="cloudRestore">Restore from cloud</button>
    <button class="cta ghost" data-action="back">Done</button>
  `, {
    back,
    copy: async () => {
      let ok = false;
      try { await navigator.clipboard.writeText(code); ok = true; } catch { /* selected below instead */ }
      if (!ok) { const t = document.getElementById('saveCode'); t?.focus(); t?.select(); }
      if (still()) savesCard(back, ok ? 'Copied. Paste it somewhere safe, like a note.' : 'Copy was blocked. Select the code and copy it by hand.');
    },
    file: () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([code + '\n'], { type: 'text/plain' }));
      a.download = `funded-backup-${dateKey()}.txt`;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      savesCard(back, `Saved as ${a.download}, usually in Downloads.`);
    },
    pick: () => {
      const input = document.getElementById('pickCode');
      input.onchange = async () => {
        if (ui.cardNo() !== picking) return;
        const f = input.files?.[0];
        if (!f || f.size > 200000) return savesCard(back, 'That file is far too big to be a Funded backup.');
        const text = (await f.text()).trim();
        if (ui.cardNo() !== picking) return;
        savesCard(back, 'The file is in the box below. Tap Restore this code to use it.');
        const box = document.getElementById('pasteCode');
        if (box) box.value = text;
      };
      input.click();
      // The card's buttons work once each: draw it again for the next tap.
      savesCard(back, note);
      const picking = ui.cardNo();
    },
    restore: () => restoreCode(document.getElementById('pasteCode')?.value ?? '', back),
    cloudOn: () => { cloud.setOn(true); if (still()) savesCard(back); },
    cloudOff: () => { cloud.setOn(false); if (still()) savesCard(back); },
    cloudNow: () => { cloud.now(); savesCard(back); }, // reads "Sending…", then redraws when it is done
    cloudGet: () => restoreCode(newer.backup, back, { code: c.code, savedAt: newer.savedAt }),
    cloudKeep: () => { cloud.overrule(); savesCard(back); },
    cloudCopy: async () => {
      let ok = false;
      try { await navigator.clipboard.writeText(showCloudCode(c.code)); ok = true; } catch { /* write it down */ }
      if (still()) savesCard(back, ok ? 'Cloud code copied. Keep it somewhere safe.' : 'Copy was blocked. Write the cloud code down instead.');
    },
    cloudRestore: async () => {
      const typed = document.getElementById('cloudFind')?.value ?? '';
      savesCard(back, 'Looking for that game…');
      const looking = ui.cardNo();
      const found = await cloud.find(typed);
      if (ui.cardNo() !== looking) return; // the player moved on
      if (!found.ok) return savesCard(back, found.reason);
      restoreCode(found.backup, back, { code: typed, savedAt: found.savedAt });
    },
  });
  const mine = savesNo = ui.cardNo();
  const still = () => ui.cardNo() === mine;
  const drawnCode = c.code;
  for (const [id, text] of typed) if (text) document.getElementById(id).value = text;
  // A copy going up, or not: say so here if the card is still up. Drawn again only when it needs other buttons.
  cloud.onChange = () => {
    if (!still()) return;
    if (cloud.error !== 'newer' && drawnCode === cloud.state.code) {
      document.getElementById('cloudStatus').textContent = cloud.status();
      document.getElementById('cloudInfo').textContent = cloud.info();
    } else savesCard(back);
  };
  if (note) document.querySelector('.saves-note').scrollIntoView({ block: 'center' });
  // Opened from a row of the Saves block in Settings or the pause card: start at that part.
  const to = part === 'code' ? 'svCode' : part === 'cloud' ? 'svCloud' : '';
  if (to) document.getElementById(to)?.scrollIntoView({ block: 'start' });
}

/** One game in a few words: where the career is, and its Rep. */
const gameLine = ({ run, meta: m }) => `${savesWhere(run)}, ${m.rep} Rep`;

/** Check a code, ask once, then write it and start again from the title with it. */
function restoreCode(text, back, fromCloud = null) {
  const r = readCode(text);
  if (!r.ok) return savesCard(back, r.reason);
  const here = loadRun() || meta.rep > 0 || meta.tutorialDone;
  const when = fromCloud?.savedAt || r.run?.savedAt;
  const go = () => {
    try {
      if (r.run) localStorage.setItem(SAVE_KEYS.run, JSON.stringify(r.run)); else localStorage.removeItem(SAVE_KEYS.run);
      if (r.daily) localStorage.setItem(SAVE_KEYS.daily, JSON.stringify(r.daily)); else localStorage.removeItem(SAVE_KEYS.daily);
      localStorage.setItem(SAVE_KEYS.meta, JSON.stringify(r.meta));
    } catch {
      return savesCard(back, 'This browser wouldn’t save it (storage full or blocked).');
    }
    meta = loadMeta(); // title() takes up the rest
    syncStamp(meta);
    if (fromCloud) cloud.adopt(fromCloud.code, fromCloud.savedAt, text);
    title();
  };
  if (!here) return go();
  ui.showCard(`
    <div class="eyebrow">Saves</div>
    <h2>Replace this phone’s game?</h2>
    ${ui.rows([['The copy', `${gameLine(r)}${when ? `, ${ago(when)}` : ''}`], ['This phone', gameLine({ run: loadRun(), meta })]])}
    <p>It replaces everything saved here. This can’t be undone.</p>
    <button class="cta" data-action="go">Replace and load</button>
    <button class="cta ghost" data-action="back">Cancel</button>
  `, { go, back: () => savesCard(back) });
}

let titleDay = ''; // the date the title was drawn on
function title() {
  S.phase = 'title';
  titleDay = dateKey();
  freshMeta();
  noteKey(SAVE_KEYS.run);
  noteKey(DAILY_KEY);
  setScene('menu');
  endTutorial();
  const saved = loadRun();
  const fresh = !meta.tutorialDone;
  const ch = challengeFor(dateKey());
  let dsaved = loadRun(DAILY_KEY);
  if (dsaved && dsaved.run?.daily?.key !== ch.key) { clearRun(DAILY_KEY); dsaved = null; } // yesterday's, unfinished
  const done = meta.daily?.[ch.key];
  // A date before Daily #1 means the phone's date is wrong: no Daily to offer.
  const early = !dailyOpen(ch.key);
  if (early && dsaved) { clearRun(DAILY_KEY); dsaved = null; }
  const dailyLabel = early ? 'Daily · check your date'
    : dsaved
    ? `Continue Daily #${ch.n}${dsaved.run.daily.practice ? ' · practice' : ''}`
    : done ? `Daily #${ch.n} · ${ui.signed(done.pnl).text} · share` : `Daily #${ch.n} · ${TIERS[ch.tier].short}`;
  const contLabel = saved && (saved.run.funded
    ? `Continue · Funded · Week ${saved.run.funded.week}`
    : `Continue · ${tierOf(saved.run).short} · Day ${saved.run.day}`);
  // The start screen in the layout every Longlight game shares (Kelbo, 8 December 2026; each game keeps
  // its own look): one big button, this game's own extras, then Saves, Settings and Help in that order,
  // then the studio foot. The Saves dot is the Settings Saves card's count.
  const n = savesPlaces();
  const dot = `<i class="sdot${n > 1 ? '' : ' warn'}" aria-hidden="true"></i>`;
  const where = saved && (saved.run.funded
    ? `Funded · Week ${saved.run.funded.week}`
    : `${tierOf(saved.run).short} · Day ${saved.run.day}`);
  ui.showCard(`
    <h1>Funded</h1>
    <p class="pitch">${fresh ? 'Five days to make $1,500. Break a rule and you\'re out.' : 'Make the target. Break a rule and you\'re out.'}</p>
    <div class="gap"></div>
    <div class="deck">
    ${saved ? `<button class="cta big" data-action="cont" aria-label="${ui.esc(contLabel)}">Continue<small>${ui.esc(where)}</small></button>`
    : `<button class="cta big" data-action="start">${fresh ? 'Start training day' : 'Start eval'}<small>${fresh ? 'One guided day, then your first eval' : `+${ui.money(TIER1.profitTarget)} in ${TIER1.evalDays} days, trade on at least ${TIER1.minTradingDays}`}</small></button>`}
    ${fresh ? '' : `<div class="tgrid">
      ${saved ? '<button class="cta ghost" data-action="start">New eval</button>' : ''}
      <button class="cta ghost" data-action="daily">${ui.esc(dailyLabel)}</button>
      <button class="cta ghost" data-action="shop"><span>Perk shop · <span class="rep">${meta.rep} Rep</span></span></button>
      <button class="cta ghost" data-action="stats">Career stats</button></div>`}
    <div class="tshared" role="group" aria-label="Saves, settings and help">
      <button class="cta ghost" data-action="saves" aria-label="Saves, ${savesBadge(n).toLowerCase()}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16v11H4z M5 8l2-3h10l2 3 M10 12h4"/></svg>Saves${fresh ? '' : dot}</button>
      <button class="cta ghost" data-action="settings"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>Settings</button>
      <button class="cta ghost" data-action="guides"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.7.3-1 .8-1 1.5v.3"/><circle cx="12" cy="16.8" r=".6" fill="currentColor"/></svg>Help</button>
    </div>
    <div class="foot">${supporter.yes() ? '<div class="ll-supporter"><span aria-hidden="true">★</span> Longlight Supporter · thank you</div>' : ''}
      A <a href="${ui.esc(STUDIO.hubUrl)}">Longlight Interactive</a> game, made in Canada${LEAF} v${ui.esc(VERSION)}</div>
    </div>
  `, {
    settings: () => settingsCard(title),
    start: () => {
      const go = () => { an.track('game_started', { how: fresh ? 'training' : 'new', first: firstVisit() }); return fresh ? intro(startTutorial) : newCareer(); };
      return saved ? replaceCareer(saved.run, go) : go();
    },
    cont: () => { an.track('game_started', { how: 'continue', first: false }); intro(() => resumeSaved(saved)); },
    daily: () => {
      if (titleDay !== dateKey()) return title(); // past midnight: a new Daily
      if (dsaved) an.track('game_started', { how: 'daily_continue', first: false });
      return early ? dailyEarlyCard() : dsaved ? intro(() => resumeSaved(dsaved)) : dailyCard(ch);
    },
    shop: () => shop(title),
    stats: () => statsCard(title),
    guides: () => guidesCard(title),
    saves: () => savesCard(title),
  }, { cls: 'title-card', clear: true });
}

// The rendered intro move (STUDIO.introVideo). Loaded at boot; if it isn't
// ready, fails, or the player asks for reduced motion, the CSS zoom runs instead.
let introReady = false;
/** `then` runs once, when the whole clip is in, has failed, or is taking too long. */
function prepIntroVideo(then) {
  const v = document.getElementById('bgIntro');
  if (!STUDIO.introVideo || matchMedia('(prefers-reduced-motion: reduce)').matches) return then();
  let told = false;
  const tell = () => { if (!told) { told = true; then(); } };
  setTimeout(tell, 15000); // some phones don't load a clip until it plays
  v.addEventListener('canplaythrough', () => { introReady = true; }, { once: true }); // enough to play, not all of it
  const whole = () => { if (v.buffered.length && v.buffered.end(v.buffered.length - 1) >= v.duration - 0.1) tell(); };
  for (const t of ['progress', 'suspend', 'canplaythrough']) v.addEventListener(t, whole);
  v.addEventListener('error', () => { introReady = false; tell(); }, { once: true });
  v.src = STUDIO.introVideo;
}

function playIntroVideo(next) {
  const v = document.getElementById('bgIntro');
  const frame = document.getElementById('frame');
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(guard);
    frame.removeEventListener('pointerdown', finish);
    window.removeEventListener('keydown', finish);
    ui.setFrameMode('desk', 'ui');
    // Keep .vid a moment so the desk appears at once instead of with the CSS fade.
    setTimeout(() => frame.classList.remove('vid'), 200);
    v.pause();
    next();
  };
  const guard = setTimeout(finish, ((v.duration || 3) + 2) * 1000); // never hang on a stalled clip
  v.addEventListener('ended', finish, { once: true });
  frame.addEventListener('pointerdown', finish); // tap or any key skips
  window.addEventListener('keydown', finish);
  v.currentTime = 0;
  v.play().then(() => frame.classList.add('vid')).catch(() => {
    if (done) return;
    done = true;
    clearTimeout(guard);
    frame.removeEventListener('pointerdown', finish);
    window.removeEventListener('keydown', finish);
    cssIntro(next);
  });
}

function intro(next) {
  unlockAudio();
  ui.hideCard();
  S.phase = 'intro';
  if (document.getElementById('frame').classList.contains('desk')) { next(); return; }
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (introReady && !reduce) { playIntroVideo(next); return; }
  cssIntro(next);
}

function cssIntro(next) {
  const ms = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--intro-ms')) || 1200;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  ui.setFrameMode('intro');
  setTimeout(() => {
    ui.setFrameMode('desk', 'ui');
    next();
  }, reduce ? 50 : ms);
}

async function boot() {
  document.getElementById('stuck')?.remove(); // the "still loading" line: the scripts are here
  an.start(() => S.phase); // $pageview, $pageleave and taps on Support Longlight
  ui.initUI({
    onBuy: () => trade(1),
    onSell: () => trade(-1),
    onFlat: flatten,
    onSize: (i) => {
      if (i >= RULES.sizes.length) return; // Max Only leaves one size
      S.sizeIndex = i;
      if (S.run) S.dirty = true;
      if (S.phase !== 'running' && S.run && S.day) render();
    },
    onPause: pause,
    onResume: resume,
    onTogglePause: () => (S.phase === 'running' ? pause() : resume()),
    onAudio: () => { cycleAudioMode(); if (pauseUp) pauseCard(); },
  });
  chart = new Chart(document.getElementById('chart'));
  initClicker();
  // Card art that fails to load is dropped, leaving the plain text card.
  document.getElementById('card').addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.remove(); }, true);
  // Settings folds: one open at a time, remembered while Settings is drawn again.
  document.getElementById('card').addEventListener('toggle', (e) => {
    const d = e.target;
    if (!d.matches?.('details.mfold')) return;
    if (d.open) {
      openFold = d.dataset.fold;
      document.querySelectorAll('#card details.mfold[open]').forEach((x) => { if (x !== d) x.open = false; });
    } else if (openFold === d.dataset.fold) openFold = null;
  }, true);
  // Only the title's own backdrop holds up the title. The desk and the intro
  // clip load after it, so a slow phone connection gets to the menu sooner.
  await loadImage('assets/wide.jpg');
  const desk = document.getElementById('bgDesk');
  if (!desk.getAttribute('src')) desk.src = desk.dataset.src;
  requestAnimationFrame(frame);
  title();
  an.track('game_ready', { load_s: Math.round(performance.now() / 100) / 10 }); // the title is up, and how long the load took
  // A Supporter answer that changes redraws the desk, and the title if it is showing.
  supporter.on(() => {
    syncProps();
    if (document.getElementById('card')?.classList.contains('title-card')) title();
  });
  supporter.check();
  // Saving for offline waits for the intro clip, or it would download the clip a second time beside it.
  const later = () => prepIntroVideo(registerOffline);
  if (document.readyState === 'complete') setTimeout(later, 0);
  else window.addEventListener('load', later, { once: true });
}

// Offline play: sw.js keeps the game's files so the home-screen app opens
// with no signal. The version in its address makes each release install fresh.
function registerOffline() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.register(`sw.js?v=${encodeURIComponent(VERSION)}`).catch(() => { /* play on without it */ });
}

boot();

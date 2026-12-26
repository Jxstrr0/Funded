// DOM for the monitor overlays and full-frame cards. No game logic here.
import { TIER1, SESSION } from './config.js';

const $ = (id) => document.getElementById(id);
const MINUS = '−';

// ---------- formatting ----------

export function money(v, cents = false) {
  const a = Math.abs(v);
  const s = a.toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
  return (v < 0 ? MINUS : '') + '$' + s;
}

/** Signed P&L with arrow: "▲ +$120" / "▼ −$45" / "$0". Never colour alone. */
export function signed(v, cents = false) {
  const r = cents ? Math.round(v * 100) / 100 : Math.round(v);
  if (r === 0) return { text: '$0', cls: '' };
  const a = Math.abs(r).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
  return r > 0 ? { text: `▲ +$${a}`, cls: 'up' } : { text: `▼ ${MINUS}$${a}`, cls: 'down' };
}

export function signedPct(v) {
  const r = Math.round(v * 10000) / 100;
  if (r === 0) return { text: '0.00%', cls: '' };
  return r > 0 ? { text: `▲ +${r.toFixed(2)}%`, cls: 'up' } : { text: `▼ ${MINUS}${Math.abs(r).toFixed(2)}%`, cls: 'down' };
}

export function clockText(minute) {
  const m = Math.min(Math.floor(minute), SESSION.marketOpenMinute + SESSION.marketMinutes);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- setup ----------

let el = {};

export function initUI(handlers) {
  el = {
    frame: $('frame'),
    screens: [$('screenTop'), $('screenBottom')],
    sym: $('sym'), px: $('px'), chg: $('chg'), clock: $('clock'), dayNum: $('dayNum'),
    pauseBtn: $('pauseBtn'), paused: $('paused'),
    news: $('newsBanner'), bell: $('bell'),
    bal: $('bal'), dayPnl: $('dayPnl'), pos: $('pos'),
    mLoss: $('mLoss'), mDd: $('mDd'), mTgt: $('mTgt'),
    sizes: $('sizes'),
    buy: $('buyBtn'), sell: $('sellBtn'), flat: $('flatBtn'),
    cardLayer: $('cardLayer'), card: $('card'),
    l2: $('l2'), opt: $('opt'), coach: $('coach'), coachText: $('coachText'), coachNext: $('coachNext'),
    chartWrap: document.querySelector('.chart-wrap'), meters: document.querySelector('.meters'),
    sr: $('sr'), srAlert: $('srAlert'),
  };
  el.coachNext.addEventListener('click', () => coachNextFn?.());

  onSize = handlers.onSize;
  setSizes(TIER1.sizes);

  // Orders fill on pointerdown. Keyboard still works via Enter/Space.
  const bind = (btn, fn) => {
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault();
      press(btn);
      fn();
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); press(btn); fn(); }
    });
  };
  bind(el.buy, handlers.onBuy);
  bind(el.sell, handlers.onSell);
  bind(el.flat, handlers.onFlat);

  // The day pauses as the finger lands, and on a short screen the card opens under it: lifting
  // that finger must not press the card's button. The next touch (or a key) counts again.
  let landed = false;
  window.addEventListener('pointerdown', () => { landed = false; }, true);
  el.cardLayer.addEventListener('click', (e) => { if (landed && e.detail) { landed = false; e.stopPropagation(); e.preventDefault(); } }, true);
  el.pauseBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); landed = true; handlers.onPause(); });
  el.paused.addEventListener('pointerdown', (e) => { e.preventDefault(); handlers.onResume(); });
  const onEnter = (node, fn) => node.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); fn(); }
  });
  onEnter(el.pauseBtn, handlers.onPause);
  onEnter(el.paused, handlers.onResume);

  // Desktop keys: B / S / F, 1-3 for size, P or Space to pause, M for sound.
  // Browser shortcuts (Ctrl/Cmd/Alt + key) are left alone, and while a card is
  // up only M works, so typing behind a card never trades.
  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.target.closest('button')) return;
    const k = e.key.toLowerCase();
    if (!el.cardLayer.hidden && k !== 'm') return;
    if (k === 'b') { press(el.buy); handlers.onBuy(); }
    else if (k === 's') { press(el.sell); handlers.onSell(); }
    else if (k === 'f') { press(el.flat); handlers.onFlat(); }
    else if (k >= '1' && k <= '3') handlers.onSize(Number(k) - 1);
    else if (k === 'p' || k === ' ') { e.preventDefault(); handlers.onTogglePause(); }
    else if (k === 'm') handlers.onAudio?.();
  });
}

let onSize = () => {};

/** Rebuild the size selector for a tier (shares of buying power, or contracts). */
export function setSizes(sizes, noun = 'buying power') {
  el.sizes.textContent = '';
  sizes.forEach((s, i) => {
    const b = document.createElement('button');
    b.textContent = s.label;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', s.contracts ? `${s.contracts} contract${s.contracts > 1 ? 's' : ''}` : s.label === 'MAX' ? 'Max size' : `${s.label} of ${noun}`);
    b.dataset.i = i;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); onSize(i); });
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') onSize(i); });
    el.sizes.appendChild(b);
  });
}

/** Order button labels: BUY / SELL / FLATTEN, or CALL / PUT / CLOSE for options. */
export function setActionLabels([buy, sell, flat]) {
  el.buy.textContent = buy;
  el.sell.textContent = sell;
  el.flat.textContent = flat;
}

/** The third order button: its label, and lit while it ends the day with a pass or stops a skip. */
export function setFlatButton(text, lit) {
  if (el.flat.textContent !== text) el.flat.textContent = text;
  el.flat.classList.toggle('lit', lit);
}

function press(btn) {
  btn.classList.add('pressed');
  setTimeout(() => btn.classList.remove('pressed'), 90);
  navigator.vibrate?.(8);
}

// ---------- frame / intro ----------

export function setFrameMode(...classes) {
  el.frame.classList.add(...classes);
}

/** Shake both monitors; `force` 1 is a nudge, 2 and up a jolt. */
export function shake(force = 1) {
  for (const s of el.screens) {
    s.style.setProperty('--shake', force.toFixed(2));
    s.classList.remove('shake');
    void s.offsetWidth;
    s.classList.add('shake');
  }
}

// ---------- top monitor ----------

/** Write only what changed: this runs every frame, and a rewrite lays the page out again. */
const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };

export function renderMarket({ ticker, last, open, minute, dayLabel }) {
  put(el.sym, ticker);
  put(el.px, last.toFixed(2));
  const c = signedPct(last / open - 1);
  put(el.chg, c.text);
  const cls = 'chg ' + c.cls;
  if (el.chg.className !== cls) el.chg.className = cls;
  put(el.clock, clockText(minute));
  put(el.dayNum, dayLabel);
}

let newsTimer = 0;
export function showNews(ev, { early = 0 } = {}) {
  el.news.hidden = false;
  el.news.className = 'news-banner ' + (ev.dir > 0 ? 'up' : 'down') + (early ? ' early' : '');
  el.news.textContent = `${ev.dir > 0 ? '▲' : '▼'} ${early ? `NEWSWIRE · in ${early}s` : 'NEWS'}: ${ev.headline}`;
  // restart the flash animation
  el.news.style.animation = 'none'; void el.news.offsetWidth; el.news.style.animation = '';
  clearTimeout(newsTimer);
  newsTimer = setTimeout(() => { el.news.hidden = true; }, 5000);
  announce(`${early ? `Newswire, in ${early} seconds` : 'News'}, ${ev.dir > 0 ? 'up' : 'down'}: ${ev.headline}`);
}
/** Count down to a marked headline in the news slot (null clears it). A notice already there stays. */
export function setNewsIn(seconds) {
  const mine = el.news.classList.contains('soon');
  if (seconds == null) { if (mine) { el.news.classList.remove('soon'); el.news.hidden = true; } return; }
  if (!el.news.hidden && !mine) return;
  clearTimeout(newsTimer);
  el.news.hidden = false;
  el.news.className = 'news-banner soon';
  el.news.textContent = `◆ NEWS IN ${seconds}`;
}
/** Neutral notice in the news slot (e.g. Mulligan used). */
export function showNotice(text) {
  el.news.hidden = false;
  el.news.className = 'news-banner';
  el.news.style.color = 'var(--lit)';
  el.news.textContent = text;
  clearTimeout(newsTimer);
  newsTimer = setTimeout(() => { el.news.hidden = true; el.news.style.color = ''; }, 6000);
  announce(text);
}

export function renderL2(book) {
  if (!book) { el.l2.hidden = true; return; }
  el.l2.hidden = false;
  const k = (n) => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n));
  const pct = Math.round(book.bidPct * 100);
  el.l2.innerHTML =
    `<span class="tag">L2</span><span class="up">BID ${k(book.bid)}</span>` +
    `<span class="bar"><i style="width:${pct}%"></i></span>` +
    `<span class="down">${k(book.ask)} ASK</span>` +
    `<span>${pct >= 50 ? '▲' : '▼'} ${pct}%</span>`;
}

/** Options strip: strike, call and put premiums, IV, earnings time (null hides it). */
export function renderOptions(o) {
  if (!o) { el.opt.hidden = true; return; }
  el.opt.hidden = false;
  el.opt.innerHTML =
    `<span class="tag">${o.strike} STRIKE</span>` +
    `<span class="up">▲C ${o.call.toFixed(2)}</span>` +
    `<span class="down">▼P ${o.put.toFixed(2)}</span>` +
    `<span class="iv">IV ${Math.round(o.iv * 100)}%</span>` +
    (o.earnings ? `<span class="earn">${esc(o.earnings)}</span>` : '');
}

export function hideNews() { clearTimeout(newsTimer); el.news.hidden = true; el.news.classList.remove('soon'); }

export function setBell(secondsLeft, holding, word = 'FLATTEN') {
  if (secondsLeft == null) {
    el.bell.hidden = true;
    el.clock.classList.remove('pulse');
    return;
  }
  if (el.bell.hidden) announce(`Closing bell in ${secondsLeft} seconds${holding ? `. ${word.toLowerCase()} your position` : ''}`, true);
  el.bell.hidden = false;
  el.bell.textContent = `BELL 0:${String(secondsLeft).padStart(2, '0')}${holding ? ` · ${word}` : ''}`;
  el.bell.className = 'bell' + (holding ? ' hot' : '');
  el.clock.classList.add('pulse');
}

/** Show or hide the pause cover. `note` swaps its text (Rewind uses it to say why). */
export function setPaused(p, note = null) {
  const hadFocus = el.paused.contains(document.activeElement);
  el.paused.hidden = !p;
  el.paused.querySelector('.paused-title').textContent = note?.title || 'Paused';
  el.paused.querySelector('.paused-sub').textContent = note?.sub || 'Tap to resume';
  if (p) {
    announce(`${note?.title || 'Paused'}. ${note?.sub || ''}`);
    if (document.activeElement === el.pauseBtn || note) el.paused.focus({ preventScroll: true });
  } else if (hadFocus) {
    el.pauseBtn.focus({ preventScroll: true });
  }
}

// ---------- screen readers ----------

/** Say something to screen readers without showing it. `urgent` interrupts. */
let srClear = 0;
export function announce(text, urgent = false) {
  const node = urgent ? el.srAlert : el.sr;
  if (!node || !text) return;
  node.textContent = '';
  // A fresh text node after a beat, so the same words twice are read twice.
  requestAnimationFrame(() => { node.textContent = text; });
  clearTimeout(srClear);
  srClear = setTimeout(() => { el.sr.textContent = ''; el.srAlert.textContent = ''; }, 6000);
}

// ---------- bottom monitor ----------

/** A meter's figure. The target rounds down, so 100% always means it's met. */
export const meterPct = (used, kind) => (kind === 'target' ? Math.floor(used * 100 + 1e-9) : Math.round(used * 100));

function meter(node, used, kind) {
  const pct = meterPct(used, kind);
  node.querySelector('b').textContent = `${pct}%`;
  node.querySelector('i').style.width = `${Math.min(100, used * 100)}%`;
  if (kind === 'target') {
    node.classList.toggle('met', used >= 1);
  } else {
    node.classList.toggle('amber', used >= 0.5 && used < 0.8);
    node.classList.toggle('red', used >= 0.8);
  }
}

// The balance counts up or down to a new value instead of jumping.
let balShown = null;
let balTarget = null;
let balRaf = 0;
function setBalance(v) {
  if (v === balTarget) return;
  balTarget = v;
  cancelAnimationFrame(balRaf);
  if (balShown === null || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    balShown = v;
    el.bal.textContent = money(v);
    return;
  }
  const from = balShown;
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / 450);
    balShown = from + (v - from) * (1 - (1 - k) ** 3);
    el.bal.textContent = money(balShown);
    if (k < 1) balRaf = requestAnimationFrame(step);
  };
  balRaf = requestAnimationFrame(step);
}

export function renderDesk(snap, day, sizeIndex, mark = null, note = null) {
  setBalance(snap.balance);
  const dp = signed(snap.dayPnl);
  el.dayPnl.textContent = dp.text;
  el.dayPnl.className = dp.cls;

  meter(el.mLoss, snap.lossUsed, 'loss');
  meter(el.mDd, snap.ddUsed, 'dd');
  meter(el.mTgt, snap.targetProgress, 'target');

  if (performance.now() < deniedUntil) {
    // keep a refusal message readable; the price ticks every ~0.1 s
  } else if (day.qty === 0 && day.locked) {
    el.pos.innerHTML = `<span class="side">DESK LOCKED</span><span class="muted">mulligan used</span>`;
  } else if (note) {
    el.pos.innerHTML = `<span class="side up">TARGET MET</span><span>${esc(note)}</span>`;
  } else if (day.qty === 0) {
    el.pos.innerHTML = `<span class="side muted">FLAT</span><span class="muted">no position</span>`;
  } else if (day.right) {
    const o = signed(snap.open);
    const what = day.right === 'C' ? 'CALL' : 'PUT';
    el.pos.innerHTML =
      `<span class="side">${day.qty} ${what}${day.qty > 1 ? 'S' : ''}</span>` +
      `<span class="muted">${day.avg.toFixed(2)} → ${mark.toFixed(2)}</span>` +
      `<span class="${o.cls}">${o.text}</span>`;
  } else {
    const side = day.qty > 0 ? 'LONG' : 'SHORT';
    const o = signed(snap.open);
    el.pos.innerHTML =
      `<span class="side">${side} ${Math.abs(day.qty).toLocaleString('en-US')}${day.maxContracts ? ' ct' : ''}</span>` +
      `<span class="muted">@ ${day.avg.toFixed(2)}</span>` +
      `<span class="${o.cls}">${o.text}</span>`;
  }

  [...el.sizes.children].forEach((b, i) => b.setAttribute('aria-checked', String(i === sizeIndex)));
}

export function setTradingEnabled(on, flat = on) { // a locked desk keeps the third button, for SKIP AHEAD
  for (const b of [el.buy, el.sell]) b.disabled = !on;
  el.flat.disabled = !flat;
}

let deniedUntil = 0;
/** Show a refused order (MAX SIZE, DESK LOCKED...) in the position line for a moment. */
export function flashDenied(text, ms = 900) {
  deniedUntil = performance.now() + ms;
  el.pos.innerHTML = `<span class="side">${esc(text)}</span>`;
  announce(text.toLowerCase());
}

// ---------- tutorial coach ----------

let coachNextFn = null;
let coachTarget = null;

/** An element or element name, as the tutorial passes them. */
const elOf = (x) => (typeof x === 'string' ? el[x] : x);

/**
 * Point at `target` (an element or element name) with a bubble. `onNext` shows a Next button.
 * `keepClear` lists more elements the bubble must not cover (the size buttons beside BUY, say).
 */
export function showCoach(target, html, onNext = null, keepClear = []) {
  hideCoach();
  const t = elOf(target);
  coachTarget = t;
  t?.classList.add('coach-focus');
  el.coachText.innerHTML = html;
  el.coachNext.hidden = !onNext;
  coachNextFn = onNext;
  el.coach.hidden = false;
  // Place the bubble above or below the target, inside the frame.
  const fr = el.frame.getBoundingClientRect();
  const tr = t ? t.getBoundingClientRect() : fr;
  // The bubble goes above or below the target and everything it must keep clear of, taken together.
  let { top: aTop, bottom: aBottom } = tr;
  for (const k of keepClear.map(elOf).filter(Boolean)) {
    const r = k.getBoundingClientRect();
    aTop = Math.min(aTop, r.top);
    aBottom = Math.max(aBottom, r.bottom);
  }
  const ch = el.coach.offsetHeight;
  const gap = fr.width * 0.03;
  const below = aBottom + gap + ch < fr.bottom - gap;
  const top = below ? aBottom + gap - fr.top : Math.max(gap, aTop - gap - ch - fr.top);
  el.coach.style.top = `${(top / fr.height) * 100}%`;
}

export function hideCoach() {
  coachTarget?.classList.remove('coach-focus');
  coachTarget = null;
  coachNextFn = null;
  el.coach.hidden = true;
}

// ---------- cards ----------

/**
 * Show a full-frame card. `actions` maps data-action names to callbacks.
 * Buttons inside the html use data-action="name".
 */
let leaveTimer = 0;
let cardCount = 0;
/** Changes with every card shown or hidden, so late work can tell whether its own card is still up. */
export const cardNo = () => cardCount;
export function showCard(html, actions = {}, { cls = '', clear = false } = {}) {
  cardCount++;
  clearTimeout(leaveTimer);
  el.cardLayer.classList.remove('leaving');
  el.card.className = 'card ' + cls;
  el.card.innerHTML = html;
  el.cardLayer.classList.toggle('clear', clear);
  el.cardLayer.hidden = false;
  setBehindCard(true);
  el.card.querySelectorAll('[data-action]').forEach((b) => {
    b.addEventListener('click', () => actions[b.dataset.action]?.(), { once: true });
  });
  el.card.querySelector('[data-action]')?.focus({ preventScroll: true });
}

export function hideCard() {
  if (el.cardLayer.hidden) return;
  cardCount++;
  clearTimeout(leaveTimer);
  setBehindCard(false);
  el.cardLayer.classList.add('leaving');
  leaveTimer = setTimeout(() => {
    el.cardLayer.hidden = true;
    el.cardLayer.classList.remove('leaving');
    el.card.innerHTML = '';
  }, 180);
}

/** While a card is up, the monitors and coach behind it can't take focus or clicks. */
function setBehindCard(on) {
  for (const n of [...el.screens, el.coach]) n.inert = on;
}

/** End-of-day review: a bar over the desk monitor with a way back to the results card. */
export function showReview(onBack) {
  const bar = document.getElementById('reviewBar');
  const btn = document.getElementById('reviewBack');
  bar.hidden = false;
  btn.onclick = () => { bar.hidden = true; btn.onclick = null; onBack(); };
  btn.focus({ preventScroll: true });
  announce('Review. Your trades are marked on the chart.');
}

/** Label and value lines on a card. Figures are typed; words and long values keep the plain font. */
export function rows(list) {
  const words = (v) => (!/\d/.test(v) || String(v).length > 24 ? ' words' : '');
  return `<ul class="rules">${list.map(([k, v, cls = '']) => `<li><span>${esc(k)}</span><b class="${cls}${words(v)}">${esc(v)}</b></li>`).join('')}</ul>`;
}

export { esc };

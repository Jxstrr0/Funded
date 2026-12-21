// Juice: short visual and haptic feedback, and backdrop changes. DOM only,
// no game logic. Everything here is skipped or toned down for players who
// ask for reduced motion.
import { TIME_OF_DAY, EDGE_PROPS, WEATHER } from './config.js';

const $ = (id) => document.getElementById(id);
const MINUS = '−';
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function restart(node, cls) {
  node.classList.remove(cls);
  void node.offsetWidth; // restart the CSS animation
  node.classList.add(cls);
}

export function buzz(pattern) {
  navigator.vibrate?.(pattern);
}

/** Brief tint on the position line after a fill: +1 buy/call, -1 sell/put, 0 flatten. */
export function fillFlash(dir) {
  const pos = $('pos');
  pos.classList.remove('fill-up', 'fill-down', 'fill-flat');
  restart(pos, dir > 0 ? 'fill-up' : dir < 0 ? 'fill-down' : 'fill-flat');
}

/** Realized P&L ("▲ +$240") floating up from the position line. Sign and arrow, never colour alone. */
export function pnlPop(value, big = false) {
  const r = Math.round(value);
  if (!r || reducedMotion()) return;
  const pos = $('pos');
  const n = document.createElement('div');
  n.className = 'pnl-pop ' + (r > 0 ? 'up' : 'down') + (big ? ' big' : '');
  const a = Math.abs(r).toLocaleString('en-US');
  n.textContent = r > 0 ? `▲ +$${a}` : `▼ ${MINUS}$${a}`;
  n.style.top = `${pos.offsetTop}px`;
  // Quick closes stack: older pops still in the air move up a line, at most 3 shown.
  pops = pops.filter((p) => p.isConnected);
  if (pops.length >= 3) pops.shift().remove();
  pops.forEach((p, i) => p.style.setProperty('--lift', String(pops.length - i)));
  pops.push(n);
  $('screenBottom').appendChild(n);
  setTimeout(() => n.remove(), 1300);
}
let pops = [];

/** Flash both monitors: 'bell' (ivory), 'fired' (red) or 'pass' (green). */
export function screenFlash(kind) {
  for (const s of [$('screenTop'), $('screenBottom')]) {
    s.dataset.flash = kind;
    restart(s, 'flashing');
  }
}

/** Pulse the desk monitor's edge while a rule meter is in the red. */
export function danger(on) {
  $('screenBottom').classList.toggle('danger', !!on);
}

/** The target meter just filled. */
export function targetHit() {
  restart($('mTgt'), 'pop');
}

// ---------- backdrop ----------

let current = null;
let token = 0;

/**
 * Crossfade the gameplay backdrop (the desk changes as the career climbs,
 * and a cardboard box appears when you're fired). A missing file keeps the
 * current backdrop. `rain` is the tier id on a rain day (moving streaks over
 * that tier's window glass), otherwise null.
 */
export function setBackdrop(src, { tod = true, props = true, rain = null } = {}) {
  const desk = $('bgDesk');
  current ??= desk.getAttribute('src');
  if (todFor === null) setTodBase(current);
  $('props').classList.toggle('off', !props); // the box and the pass desk have their own props
  $('deskMouse').classList.toggle('off', !(props && (tod || rain))); // crops exist for the plain and rain desks only
  setRainStreaks(rain);
  const my = ++token; // cancels a crossfade still loading, even when the desk we want is already up
  if (!src || src === current) return;
  const img = new Image();
  img.onload = () => {
    if (my !== token) return;
    current = src;
    const alt = $('bgAlt');
    alt.src = src;
    alt.classList.add('show');
    setTodBase(null); // no morning/evening layers over the crossfade
    setTimeout(() => {
      if (my !== token) return;
      desk.src = src;
      setTodBase(tod ? src : null);
      alt.classList.remove('show');
    }, reducedMotion() ? 20 : 750);
  };
  img.src = src;
}

/** Rain running down the window glass (WEATHER.streaks); null stops it. */
function setRainStreaks(tier) {
  const box = $('rain');
  const strips = (tier && WEATHER.streaks[tier]) || null;
  box.classList.toggle('on', !!strips);
  if (!strips || box.dataset.tier === tier) return;
  box.dataset.tier = tier;
  box.replaceChildren(...strips.map((r) => {
    const s = document.createElement('span');
    s.style.cssText = `left:${r.l}%;top:${r.t}%;width:${r.w}%;height:${r.h}%`;
    return s;
  }));
}

// ---------- time of day ----------

let todFor = null;
let todShare = 0;
let todDrawn = ''; // the opacities last written, so an unchanged frame touches no DOM

/** Load the -am / -pm versions of a desk backdrop (null: none). */
function setTodBase(src) {
  todFor = src ?? '';
  for (const [id, t] of [['bgAm', 'am'], ['bgPm', 'pm']]) {
    const el = $(id);
    el.classList.remove('ok');
    el.onload = null;
    if (!src) { el.removeAttribute('src'); continue; }
    const want = src.replace(/\.jpg$/, `-${t}.jpg`);
    el.onload = () => { if (todFor === src) { el.classList.add('ok'); setTimeOfDay(todShare); } };
    el.onerror = () => el.classList.remove('ok');
    el.src = want;
  }
}

/** Light the desk for a moment of the day: 0 = the open, 1 = the bell. */
export function setTimeOfDay(share) {
  todShare = Math.max(0, Math.min(1, share));
  const t = TIME_OF_DAY;
  const am = Math.max(0, 1 - todShare / t.amFadeEnd);
  const pm = Math.max(0, (todShare - t.pmFadeStart) / (1 - t.pmFadeStart)) * t.pmPeak;
  const a = am.toFixed(3), p = pm.toFixed(3);
  const mouse = $('deskMouse');
  const key = `${a}|${p}|${mouse.dataset.key ?? ''}|${mouse.childElementCount}`; // new mouse layers need a write too
  if (key === todDrawn) return;
  todDrawn = key;
  $('bgAm').style.opacity = a;
  $('bgPm').style.opacity = p;
  for (const n of mouse.querySelectorAll('[data-tod]')) n.style.opacity = n.dataset.tod === 'am' ? a : p;
}

// ---------- edge props on the desk ----------

/**
 * Show a prop on the desk for each edge the career holds. `tier` picks the
 * render set (each desk has its own light); an edge with no layout entry, or
 * a file that fails to load, is simply left off.
 */
export function setDeskProps(tier, edges = [], supporter = false) {
  const box = $('props');
  const layout = EDGE_PROPS.layout[tier] || {};
  const order = Object.keys(layout);
  let want = edges.filter((id) => layout[id]);
  if (supporter) {
    // Longlight Supporters get the studio mug (in the coffee slot; with the Coffee edge it is the
    // steaming mug instead of the plain one) and a plaque on the partition. Looks only.
    want = want.includes('coffee') ? want.map((id) => (id === 'coffee' ? 'supporterCoffee' : id)) : [...want, 'supporterMug'];
    want.push('supporterPlaque');
    want = want.filter((id) => layout[id]);
  }
  const key = tier + ':' + want.join(',');
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  const keep = new Map([...box.children].map((n) => [n.dataset.key, n]));
  for (const id of want) {
    const k = tier + ':' + id;
    if (keep.has(k)) { keep.delete(k); continue; }
    const r = layout[id];
    const img = document.createElement('img');
    img.className = 'prop';
    img.alt = '';
    img.dataset.key = k;
    img.style.cssText = `left:${r.l}%;top:${r.t}%;width:${r.w}%;height:${r.h}%;z-index:${order.indexOf(id) + 1}`;
    img.onload = () => requestAnimationFrame(() => img.classList.add('in'));
    img.onerror = () => img.remove();
    img.src = `${EDGE_PROPS.dir}/${tier}/${id}.webp`;
    box.appendChild(img);
  }
  for (const n of keep.values()) n.remove();
}

// Firm rules and account maths. Pure: no DOM, no timers.
import { TIER1, PERKS, EDGES, MANDATES, FUNDED, CLOSE_SLACK } from './config.js';

const edgeById = (id) => EDGES.find((e) => e.id === id);

export const RULE_TEXT = {
  dailyLoss: { name: 'Daily loss limit', detail: (r) => `You lost $${r.dailyLossLimit.toLocaleString('en-US')} in one day, counting open P&L.` },
  drawdown: { name: 'Trailing max drawdown', detail: () => 'You fell too far from your best closing balance. That is the DD bar.' },
  flatAtBell: { name: 'Held past the bell', detail: () => 'You were still holding a position when the market closed.' },
  target: { name: 'Profit target not reached', detail: (r) => `The eval ended after ${r.evalDays} days without reaching the target.` },
  minDays: { name: 'Minimum trading days', detail: (r) => `You need at least ${r.minTradingDays} days with a trade.` },
};

/**
 * Tier rules for today with the run's perks, the career's edges and mandates
 * applied. `career` is edges.careerOf(run): {edges, mandates, hot}.
 */
export function effectiveRules(perks = [], rules = TIER1, career = {}) {
  const edges = career.edges || [];
  const mandates = career.mandates || [];
  const out = { ...rules };
  let loss = 1;
  if (perks.includes('thickSkin')) loss += PERKS.find((p) => p.id === 'thickSkin').lossBuffer;
  if (edges.includes('riskFriend')) loss += edgeById('riskFriend').lossBuffer;
  if (mandates.includes('tightLeash')) loss -= MANDATES.find((m) => m.id === 'tightLeash').lossCut;
  if (career.hot) loss += edgeById('hotHand').lossBoost;
  if (edges.includes('leverageLoan')) loss -= edgeById('leverageLoan').lossCut;
  if (loss !== 1) out.dailyLossLimit = Math.round(rules.dailyLossLimit * loss);
  if (edges.includes('shortWeek') && !rules.funded) out.profitTarget = Math.round(rules.profitTarget * (1 - edgeById('shortWeek').targetCut));
  if (edges.includes('coffee')) out.clockScale = 1 + edgeById('coffee').slowdown;
  if (career.hot) {
    // Hot Hand: sizes buy more today (buying power, contracts, or premium budget); the loss limit grows too (above).
    const k = 1 + edgeById('hotHand').sizeBoost;
    if (rules.option) {
      out.option = { ...rules.option, premiumBudget: Math.round(rules.option.premiumBudget * k) };
      out.maxContracts = Math.round(rules.maxContracts * k);
    } else if (rules.contract) out.maxContracts = Math.round(rules.maxContracts * k);
    else out.buyingPowerMultiplier = Math.round(rules.buyingPowerMultiplier * k * 100) / 100;
    out.hot = true;
  }
  if (edges.includes('leverageLoan')) {
    // Leverage Loan (cursed): every size buys 40% more, on top of Hot Hand.
    const k = 1 + edgeById('leverageLoan').sizeBoost;
    const o = out.option || rules.option;
    if (rules.option) {
      out.option = { ...o, premiumBudget: Math.round(o.premiumBudget * k) };
      out.maxContracts = Math.round((out.maxContracts ?? rules.maxContracts) * k);
    } else if (rules.contract) out.maxContracts = Math.round((out.maxContracts ?? rules.maxContracts) * k);
    else out.buyingPowerMultiplier = Math.round((out.buyingPowerMultiplier ?? rules.buyingPowerMultiplier) * k * 100) / 100;
  }
  if (edges.includes('biggerBook') && rules.contract) out.maxContracts = (out.maxContracts ?? rules.maxContracts) + edgeById('biggerBook').extraContracts;
  if (edges.includes('deepPockets') && rules.option) {
    const o = out.option || rules.option;
    out.option = { ...o, premiumBudget: Math.round(o.premiumBudget * (1 + edgeById('deepPockets').budgetBoost)) };
  }
  if (edges.includes('ironStomach')) out.trailingDrawdown = Math.round(rules.trailingDrawdown * (1 + edgeById('ironStomach').drawdownBoost));
  if (edges.includes('insurance')) out.insurance = edgeById('insurance').refund;
  if (edges.includes('bellClerk')) out.bellClerk = true;
  if (edges.includes('thetaShield') && rules.option) {
    const t = edgeById('thetaShield');
    out.option = { ...(out.option || rules.option), ivScale: t.ivScale };
  }
  if (mandates.includes('maxOnly')) {
    out.sizes = rules.sizes.filter((s) => s.label === 'MAX');
    out.defaultSizeIndex = 0;
  }
  // These cards change your size and limit, never the market: headlines are sized by the rules without them.
  const others = edges.filter((id) => !edgeById(id)?.keepsNews);
  if (others.length < edges.length) out.newsRules = effectiveRules(perks, rules, { ...career, edges: others });
  if (mandates.includes('noFlatten')) out.noFlatten = true;
  if (mandates.includes('blindNews')) out.blindNews = true;
  return out;
}

/**
 * One line for the "You're fired" card on what went wrong and what would have
 * helped, from the day as it stood when the rule broke. `price` is the mark the
 * position was held at; `news` the day's headlines.
 */
export function firedLesson(rule, day, price, rules, { news = [], ticksPerCandle = 24 } = {}) {
  if (rule === 'flatAtBell') return `Win or lose, tap ${rules.option ? 'CLOSE' : 'FLATTEN'} before the bell countdown runs out.`;
  const lost = -openPnl(day, price);
  if (!day.qty || lost <= 0) return 'Several small losses add up. After two bad trades, sit out until the next headline.';
  const usd = (v) => `$${Math.round(v).toLocaleString('en-US')}`;
  // A headline in the last few candles that hit a position already open.
  const dir = day.right ? (day.right === 'C' ? 1 : -1) : Math.sign(day.qty);
  const opened = (day.fills || []).at(-1)?.tick ?? 0;
  const hit = news.some((n) => n.dir === -dir && n.tick > opened && n.tick <= day.tick && day.tick - n.tick <= 5 * ticksPerCandle);
  const lead = hit ? 'The news went against you. ' : '';
  // The same loss at the tier's smallest size.
  const s = rules.sizes[0];
  const unit = s.contracts ?? Math.floor((s.share * (rules.option ? rules.option.premiumBudget : day.buyingPower)) / (day.avg * (day.mult ?? 1)));
  const times = Math.abs(day.qty) / Math.max(1, unit);
  if (times >= 1.5) return `${lead}You held ${Math.round(times)}x the smallest size. At ${s.label}${s.contracts ? ' contract' : ''}, the trade that got you would have cost ${usd(lost / times)}, not ${usd(lost)}.`;
  return `${lead}The trade that got you was down ${usd(lost)}. Getting out sooner costs less than waiting for it to come back.`;
}

export function newRun(rules = TIER1, seed = (Math.random() * 2 ** 32) >>> 0, perks = [], career = {}) {
  const mull = PERKS.find((p) => p.id === 'mulligan');
  const dd = (career.edges || []).includes('ironStomach') ? Math.round(rules.trailingDrawdown * (1 + edgeById('ironStomach').drawdownBoost)) : rules.trailingDrawdown;
  return {
    edges: [...(career.edges || [])],       // picked after days survived; kept through promotions
    mandates: [...(career.mandates || [])], // handicaps chosen before the career
    rewinds: career.rewinds || 0,           // Rewind edge uses left
    draft: null,                            // pending edge pick: {key, rerolls}
    seed,
    tier: rules.id || 'tier1',
    perks: [...perks],       // snapshot at run start
    mulligans: perks.includes('mulligan') ? mull.uses : 0,
    day: 1,                  // 1-based day number
    balance: rules.startBalance,
    highEod: rules.startBalance,
    floor: Math.min(rules.startBalance - dd, rules.floorLocksAt),
    daysCounted: 0,
    history: [],             // per-day results
  };
}

export function newDay(run, rules = TIER1) {
  const futures = !!rules.contract;
  const options = !!rules.option;
  return {
    startBalance: run.balance,
    buyingPower: futures || options ? 0 : Math.round(run.balance * rules.buyingPowerMultiplier),
    maxContracts: futures || options ? rules.maxContracts : null, // whole-contract cap
    mult: futures ? rules.contract.pointValue : options ? rules.option.multiplier : 1, // $ per 1.00 move per unit
    right: null,             // options: 'C' (calls) or 'P' (puts) while holding; qty is then a positive count
    qty: 0,                  // signed net units (shares or contracts): + long, - short
    avg: 0,
    realized: 0,
    trades: 0,
    tick: -1,                // last processed tick
  };
}

/**
 * Apply a fill of signed `delta` shares at `price`. Returns {qty, avg, realized}
 * where realized is the P&L closed by this fill. Crossing zero reverses.
 */
export function applyFill(qty, avg, delta, price, mult = 1) {
  if (delta === 0) return { qty, avg, realized: 0 };
  const next = qty + delta;
  // Opening or adding in the same direction.
  if (qty === 0 || Math.sign(qty) === Math.sign(delta)) {
    const newAvg = (Math.abs(qty) * avg + Math.abs(delta) * price) / Math.abs(next);
    return { qty: next, avg: newAvg, realized: 0 };
  }
  // Reducing, closing or reversing.
  const closed = Math.min(Math.abs(delta), Math.abs(qty));
  const realized = closed * (price - avg) * Math.sign(qty) * mult;
  if (next === 0) return { qty: 0, avg: 0, realized };
  if (Math.sign(next) === Math.sign(qty)) return { qty: next, avg, realized };
  return { qty: next, avg: price, realized }; // reversed: remainder opens at price
}

/** Max whole units (shares, or contracts for futures) the net position may hold at this price. */
export function maxShares(day, price) {
  if (day.maxContracts) return day.maxContracts;
  return Math.floor(day.buyingPower / price);
}

/**
 * Signed share delta for a BUY (side=+1) or SELL (side=-1) press at a size share.
 * Never lets the net position exceed buying power; a press that would go over
 * fills only up to the cap. Shares: a press the other way that is about the size
 * of the position closes it exactly, so the price moving in between doesn't
 * leave a share or two behind. A clearly bigger one still reverses.
 */
export function orderDelta(day, side, size, price) {
  const cap = maxShares(day, price);
  // `size` is a share of buying power (number or {share}), or {contracts} for futures.
  const share = typeof size === 'number' ? size : size.share;
  const want = size.contracts ?? (day.maxContracts ? Math.floor(share * cap) : Math.floor((share * day.buyingPower) / price));
  const held = Math.abs(day.qty);
  if (!day.maxContracts && side === -Math.sign(day.qty) && Math.abs(want - held) <= held * CLOSE_SLACK) return -day.qty;
  const room = side > 0 ? cap - day.qty : cap + day.qty;
  return side * Math.max(0, Math.min(want, room));
}

/**
 * Options: contracts bought by one CALL or PUT press at premium `prem`.
 * A size buys a share of the premium budget; the whole position may cost at
 * most the budget, and hold at most maxContracts.
 */
export function optionOrder(day, size, prem, rules) {
  const o = rules.option;
  const cost = prem * o.multiplier;
  const spent = day.qty * day.avg * o.multiplier;
  const want = Math.floor((size.share * o.premiumBudget) / cost);
  const room = Math.min(Math.floor((o.premiumBudget - spent) / cost + 1e-9), rules.maxContracts - day.qty);
  return Math.max(0, Math.min(want, room));
}

/** The price a position is marked at: the underlying, or for options the held side's premium. */
export function openPnl(day, price) {
  return day.qty === 0 ? 0 : day.qty * (price - day.avg) * (day.mult ?? 1);
}

const clamp01 = (x) => Math.max(0, Math.min(1, x));

/** Live account view and rule check at a price. */
export function snapshot(run, day, price, rules = TIER1) {
  const open = openPnl(day, price);
  const balance = day.startBalance + day.realized;
  const equity = balance + open;
  const dayPnl = equity - day.startBalance;
  const lossUsed = clamp01(-dayPnl / rules.dailyLossLimit);
  const ddUsed = clamp01((run.floor + rules.trailingDrawdown - equity) / rules.trailingDrawdown);
  const targetProgress = clamp01((equity - rules.startBalance) / rules.profitTarget);
  let breach = null;
  if (dayPnl <= -rules.dailyLossLimit) breach = 'dailyLoss';
  else if (equity <= run.floor) breach = 'drawdown';
  return { open, balance, equity, dayPnl, lossUsed, ddUsed, targetProgress, breach };
}

/** True once closing the day now would pass the eval: flat, target banked, enough days traded. */
export function readyToPass(run, day, rules = TIER1) {
  return !run.funded && !run.daily && day.qty === 0
    && day.startBalance + day.realized >= rules.startBalance + rules.profitTarget
    && run.daysCounted + (day.trades > 0 ? 1 : 0) >= rules.minTradingDays;
}

/**
 * What to do next once the target is banked and the player is flat, in a few
 * words for the position line. Null while there is still a target to make.
 */
export function targetNote(run, day, rules = TIER1) {
  if (run.funded || run.daily || day.qty !== 0 || day.locked) return null;
  if (day.startBalance + day.realized < rules.startBalance + rules.profitTarget) return null;
  if (readyToPass(run, day, rules)) return 'close the day and you pass';
  const left = rules.minTradingDays - run.daysCounted; // days still to count, today included
  if (left > 0 && !day.trades) return 'trade once today, so it counts';
  const after = left - 1;
  return `stay flat, ${after} more day${after > 1 ? 's' : ''} to trade`;
}

/**
 * SKIP AHEAD: when the fast clock should stop, in ms of the day, or null when the wait is too
 * short to skip. That's `lead` ms before the next headline in `times`, or the bell after the last.
 */
export function skipStop(elapsed, times, bell, lead, min) {
  const next = times.find((t) => t > elapsed);
  const stop = next == null ? bell : next - lead;
  return stop - elapsed >= min ? stop : null;
}

/**
 * Close the day after the bell. Assumes the position is flat (else the caller
 * fires the player for flatAtBell). Returns the updated run and an outcome:
 * 'next' | 'pass' | 'failTarget' | 'failMinDays'.
 */
export function closeDay(run, day, rules = TIER1) {
  const raw = day.startBalance + day.realized;
  // Insurance edge: part of a red day's loss comes back at the close.
  const refund = rules.insurance && raw < day.startBalance ? Math.round((day.startBalance - raw) * rules.insurance) : 0;
  const balance = raw + refund;
  const counted = day.trades > 0;
  const daysCounted = run.daysCounted + (counted ? 1 : 0);
  const highEod = Math.max(run.highEod, balance);
  const floor = Math.max(run.floor, Math.min(highEod - rules.trailingDrawdown, rules.floorLocksAt));
  const result = { day: run.day, pnl: balance - day.startBalance, balance, counted, trades: day.trades, refund };
  if (day.type) result.type = day.type;
  if (run.funded) return closeFundedDay(run, result, { balance, highEod, floor, daysCounted }, rules);
  const next = { ...run, balance, highEod, floor, daysCounted, history: [...run.history, result] };

  const hitTarget = balance >= rules.startBalance + rules.profitTarget;
  let outcome = 'next';
  if (hitTarget && daysCounted >= rules.minTradingDays) outcome = 'pass';
  else if (run.day >= rules.evalDays) outcome = hitTarget ? 'failMinDays' : 'failTarget';
  else if (rules.minTradingDays - daysCounted > rules.evalDays - run.day) outcome = 'failMinDays';
  if (outcome === 'next') next.day = run.day + 1;
  return { run: next, outcome, result };
}

/**
 * Mulligan: forgive one rule break. The caller flattens the position and locks
 * the desk for the rest of the day. If equity sits at or below the drawdown
 * floor, the floor drops to leave `floorRoom` below the balance (and the
 * high-water mark follows, so the floor doesn't snap back at the close).
 */
export function applyMulligan(run, balance, rules = TIER1) {
  const room = PERKS.find((p) => p.id === 'mulligan').floorRoomDailyLimits * rules.dailyLossLimit;
  const next = { ...run, mulligans: run.mulligans - 1 };
  if (balance <= run.floor) {
    next.floor = balance - room;
    next.highEod = next.floor + rules.trailingDrawdown;
  }
  return next;
}

/**
 * Funded phase: no target and no eval days. Every FUNDED.weekDays days the
 * week's profit is split and paid out, and the account resets to its start
 * (a red week carries over). Outcome 'next' or 'payout'.
 */
function closeFundedDay(run, result, acct, rules, cfg = FUNDED) {
  const f = run.funded;
  const next = { ...run, ...acct, history: [...run.history, result] };
  const dayOfWeek = next.history.length;
  if (dayOfWeek < cfg.weekDays) return { run: { ...next, day: run.day + 1 }, outcome: 'next', result };
  const profit = acct.balance - rules.startBalance;
  const split = profit >= cfg.bonusAt ? cfg.bonusSplit : cfg.split;
  const paid = profit > 0 ? Math.round(profit * split) : 0;
  const week = { week: f.week, pnl: next.history.reduce((s, d) => s + d.pnl, 0), profit, paid, split: paid ? split : 0, days: next.history };
  week.carried = profit - week.pnl; // a loss brought in from the weeks before (0 or less)
  const reset = paid
    ? { balance: rules.startBalance, highEod: rules.startBalance, floor: Math.min(rules.startBalance - rules.trailingDrawdown, rules.floorLocksAt) }
    : {};
  return {
    run: { ...next, ...reset, day: run.day + 1, history: [], lastPnl: result.pnl, funded: { ...f, week: f.week + 1, paid: f.paid + paid, weeks: [...(f.weeks || []), { week: f.week, pnl: week.pnl, paid }] } },
    outcome: 'payout',
    result,
    week,
  };
}

/** Rules for the funded phase: the tier's account with a payout-bonus line instead of a target. */
export function fundedRules(rules, cfg = FUNDED) {
  return { ...rules, funded: true, profitTarget: cfg.bonusAt, evalDays: cfg.weekDays, name: `Funded · ${rules.short}`, next: null };
}

/** A funded career starts from a passed top-tier run: same edges and perks, a fresh account. */
export function startFunded(run, rules) {
  const r = newRun(rules, run.seed ^ 0x5eed, run.perks, { edges: run.edges, mandates: run.mandates, rewinds: run.rewinds });
  return { ...r, mulligans: run.mulligans, funded: { week: 1, paid: 0, weeks: [] } };
}

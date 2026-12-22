// Guided first day. A small step machine driven by events from main.js.
// It teaches the core move by doing it: buy a climb and bank it, then sell the
// bad news, ride the slide, and get out before the bell. The tape is scripted
// (TUTORIAL in config.js), so both trades win if you follow along.
// `api` (from main): hold(bool), allow(array|null), seekCandle(n), seekBellWindow(),
// after(ms, fn) on the session clock (so a pause pauses it too), finish(),
// coach(target, html, onNext, keepClear), hideCoach()
import { TUTORIAL, TIER1 } from './config.js';

export function createTutorial(api) {
  let step = '';

  const go = (name) => {
    step = name;
    STEPS[name]();
  };

  const STEPS = {
    chart() {
      api.seekCandle(TUTORIAL.startCandle);
      api.hold(true);
      api.allow([]);
      api.coach('chartWrap',
        'This is the price of one stock, <b>NOVA</b>, through the day. Guess which way it goes next and you make money.',
        () => go('buy'));
    },
    buy() {
      api.allow(['buy']);
      api.coach('buy', 'It\'s been climbing. Tap <b>BUY</b> to bet it keeps going up.', null, ['sizes']);
    },
    ride() {
      api.hideCoach();
      api.allow([]);
      api.hold(false);
      api.after(TUTORIAL.rideMs, () => go('flatten'));
    },
    flatten() {
      api.hold(true);
      api.allow(['flat']);
      api.coach('flat', 'You\'re up, but it isn\'t yours while you\'re still in. Tap <b>FLATTEN</b> to get out and keep it.', null, ['pos', 'sizes']);
    },
    banked() {
      // A beat before the next bubble: the P&L floats up, and the finger that
      // tapped FLATTEN is off the glass before a Next button can land under it.
      api.hideCoach();
      api.allow([]);
      api.hold(false);
      api.after(TUTORIAL.bankedMs, () => go('rules'));
    },
    rules() {
      api.hold(true);
      api.allow([]);
      api.coach('meters',
        `Banked. These bars are the firm's rules. Fill <b>LOSS</b> (today) or <b>DD</b> (down from your best) and you're fired. To pass, fill <b>TGT</b> and trade on at least <b>${TIER1.minTradingDays} days</b>.`,
        () => go('newsWait'));
    },
    newsWait() {
      api.seekCandle(TUTORIAL.newsCandle);
      api.hold(false);
      api.coach('chartWrap', 'The <b>◆</b> on the clock is news. You know <b>when</b>, never which way. Here it comes.');
    },
    sell() {
      api.hold(true);
      api.allow(['sell']);
      api.coach('sell', 'Bad news. The price often keeps sliding for a few seconds. Tap <b>SELL</b> to bet on the fall. You don\'t need to own any first.', null, ['sizes']);
    },
    slide() {
      api.hideCoach();
      api.allow([]);
      api.hold(false);
      api.after(TUTORIAL.slideMs, () => go('bell'));
    },
    bell() {
      api.seekBellWindow();
      api.allow(['flat']);
      api.coach('flat', 'The day is nearly over. Hold anything past the <b>16:00 bell</b> and you\'re fired, even if you\'re winning. Get out: tap <b>FLATTEN</b>.', null, ['pos', 'sizes']);
    },
    done() {
      api.hideCoach();
      api.allow([]);
      api.after(TUTORIAL.doneMs, api.finish);
    },
  };

  return {
    start: () => go('chart'),
    onTrade(kind) {
      if (step === 'buy' && kind === 'buy') go('ride');
      else if (step === 'flatten' && kind === 'flat') go('banked');
      else if (step === 'sell' && kind === 'sell') go('slide');
      else if (step === 'bell' && kind === 'flat') go('done');
    },
    onNews() {
      if (step === 'newsWait') go('sell');
    },
    stop() { api.hideCoach(); step = ''; },
  };
}

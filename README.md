# Funded

A roguelike prop-firm trading game for the browser, by Longlight Interactive.
You get a funded eval account, trade a fast simulated market, and pass the firm's rules.
Break a rule and you're fired.

Play: https://funded.longlight.games (GitHub Pages, `main` branch root)

## Status

- **Stage 1: one playable day.** Done.
- **Stage 2: rules engine and fired screen.** Done.
- **Five-day eval** plays day to day in memory, with minimum days, early pass, and pass screen.
- **Stage 3: saving.** Done. Reload resumes the day in progress, paused.
- **Stage 4: Reputation, perks, guided first day.** Done.
- **Stage 5: futures tier.** Done. Pass Tier 1 to move up to the $50k futures desk.
- **Stage 6: options tier.** Done. Pass Tier 2 to move up to $100k options: CALL / PUT / CLOSE on one strike a day, with time decay and an earnings volatility crush.
- **Sound:** ElevenLabs effects, ambience and music. Toggle on the title screen or with M.
- **Stage 7: polish.** Done. Card transitions, screen flashes, floating P&L, haptics, and a desk that changes as your career climbs (and a cardboard box when you're fired).
- **Roguelike layer.** Pick an edge after every day you survive (kept for the career, lost when fired), take on optional mandates for more Rep, and buy Pre-market, Reroll, Analyst and Head Start in the perk shop.

## Tuning

Every number lives in `js/config.js`:

- `TIER1`: balance, target, daily loss limit, drawdown, min days, buying-power multiplier, size buttons.
- `TIER2` (futures) and `TIER3` (options): the same rules, plus the contract, premium budget, implied volatility and earnings shock settings.
- `SESSION`: day length (180 s), candles, ticks per candle, bell warning.
- `TIME_OF_DAY`: when the morning light fades out and the closing-bell light fades in over the desk.
- `PERKS`, `REPUTATION`, `TUTORIAL`: perk costs and effects, Rep formula, the scripted training day.
- `EDGES`, `EDGE_CHOICES`, `MANDATES`: the edge cards picked during a career (effects and how often each is offered; `weight: 1` is rare) and the optional handicaps with their Rep bonuses.
- `ENGINE`: volatility, trend drift, regimes, intraday U-curve, news count, jump cap (`shockCapShareOfDailyLimit`).

Screen positions are CSS variables at the top of `css/style.css` (`--top-*`, `--bot-*`, the intro zoom values).
They are percentages of the 9:16 frame, so sharper renders at the same framing need no change.

## Testing aids

- Add `?speed=10` to the URL to run the market clock 10x faster (up to 60x).
- Desktop keys: **B** buy, **S** sell, **F** flatten, **1–3** size, **P** or **Space** pause.
- Logic tests (no install needed, Node 22+): `node --test tests/*.test.js`
- Balance check: `node tools/balance.mjs` plays thousands of evals with each edge and mandate and prints pass and firing rates (about a minute). `node tools/levers.mjs` tries one tuning change at a time (target, news, eval days) for a careful and an aggressive player.

## Files

```
index.html        page and monitor markup
css/style.css     frame, screen rectangles, cards
js/config.js      all tuning numbers
js/engine.js      seeded price engine (pure)
js/rules.js       firm rules and account maths (pure)
js/options.js     option pricing: Black-Scholes, IV pump and crush (pure)
js/chart.js       canvas candlesticks
js/ui.js          monitor overlays, meters, cards
js/audio.js       sound: ElevenLabs files in assets/audio/, synth fallback
js/fx.js          juice: flashes, P&L pops, haptics, backdrop crossfades
js/save.js        localStorage save and resume
js/meta.js        Reputation, perk shop, tutorial flag
js/analytics.js   anonymous play counts (cookieless PostHog notes; off on itch, off the live address, and in Settings)
js/edges.js       edge drafts, mandates, Rep multiplier (pure)
js/tutorial.js    guided training day
js/main.js        boot, intro, game loop and state machine
assets/           desk.jpg, desk-tier2.jpg, desk-tier3.jpg (+ -am / -pm light), desk-fired.jpg (gameplay), wide.jpg (intro), audio/
art/              build_scene.py: the Blender scene that renders the backdrops
tools/balance.mjs bot that plays thousands of evals to compare edges and mandates
tools/levers.mjs  what-if: one tuning change at a time, careful vs aggressive
tools/sim.mjs     the shared bot
tests/            node:test suites for engine and rules
```

No build step, no framework, no npm.

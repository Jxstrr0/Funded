// Renders the home-screen icons, favicon and link-preview image from the
// game's own look: two lit candles and the price line on a pane of dark
// glass, and the start screen's type over the wide desk render.
// Run from the repo root:  node tools/icons.mjs
// Needs Playwright (preinstalled in the session container) and Pillow
// (python3) for favicon.ico. Writes assets/icons/*.png, assets/og.jpg and
// favicon.ico.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = resolve('.');
// Pages are served from a made-up host through a Playwright route, so the
// font and the desk render load the same way they do on the site.
const HOST = 'http://icons.local';
const url = (p) => `${HOST}/${p}`;

const font = `@font-face { font-family: 'Oxanium'; font-weight: 200 800;
  src: url('${url('assets/fonts/oxanium-latin.woff2')}') format('woff2'); }
  @font-face { font-family: 'B612'; src: url('${url('assets/fonts/b612-latin-400.woff2')}') format('woff2'); }
  html, body { margin: 0; background: #050B13; }
  body { font-family: 'B612', sans-serif; }`;

// Square icon, drawn on a 100 x 100 grid: a red candle, a taller green one
// and the cyan price line across them, lit on dark glass. All of it sits
// inside the middle 80%, so a maskable crop (circle, squircle) never cuts it.
const icon = (size, view = '0 0 100 100') => `<style>html, body { margin: 0; } svg { display: block; }</style>
  <svg width="${size}" height="${size}" viewBox="${view}">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="0.6" y2="1"><stop offset="0" stop-color="#1E3D52"/><stop offset="0.45" stop-color="#0C1C2B"/><stop offset="1" stop-color="#050B13"/></linearGradient>
      <filter id="b" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="4"/></filter>
    </defs>
    <rect width="100" height="100" fill="url(#g)"/>
    <path d="M0 0H62L24 100H0Z" fill="#fff" opacity="0.05"/>
    <g id="c">
      <g fill="#FF5A64"><rect x="32" y="40" width="4" height="40" rx="2"/><rect x="26" y="48" width="16" height="24" rx="2.5"/></g>
      <g fill="#2FD07C"><rect x="58" y="18" width="4" height="54" rx="2"/><rect x="51" y="27" width="18" height="36" rx="2.5"/></g>
      <path d="M14 27H86" stroke="#4DE3F5" stroke-width="4" stroke-linecap="round"/>
    </g>
    <use href="#c" filter="url(#b)" opacity="0.7" style="mix-blend-mode: screen"/>
  </svg>`;

// Browser tabs are tiny and never cropped, so the candles fill more of them.
const TIGHT = '12 11 76 76';

// Link preview, 1200x630: the wide desk render on the right, the start
// screen's type and its lit button on the left.
const og = `<style>${font}
  .o { position: relative; width: 1200px; height: 630px; overflow: hidden; color: #fff; }
  .o img { position: absolute; right: 0; top: 0; width: 760px; height: 630px; object-fit: cover; object-position: 50% 52%; }
  .o .fade { position: absolute; inset: 0; background: linear-gradient(90deg, #050B13 37%, rgba(5,11,19,0.7) 52%, rgba(5,11,19,0) 72%); }
  .o .t { position: absolute; left: 72px; top: 50%; transform: translateY(-50%); }
  h1 { margin: 0 0 14px -5px; font-family: 'Oxanium'; font-size: 172px; line-height: 1; letter-spacing: -0.03em; font-weight: 700; text-shadow: 0 0 56px rgba(77,227,245,0.5); }
  p { margin: 0 0 40px; font-size: 35px; line-height: 1.35; max-width: 560px; }
  b { display: inline-block; padding: 24px 44px; border-radius: 18px; background: #4DE3F5; color: #04181E; font-family: 'Oxanium'; font-size: 36px; font-weight: 700;
      box-shadow: 0 0 44px rgba(77,227,245,0.45); }
</style><div class="o"><img src="${url('assets/wide.jpg')}"><div class="fade"></div>
  <div class="t"><h1>Funded</h1><p>Five days to make $1,500.<br>Break a rule and you're out.</p><b>Free in your browser</b></div></div>`;

const shots = [
  ['assets/icons/icon-512.png', icon(512), 512, 512],
  ['assets/icons/icon-192.png', icon(192), 192, 192],
  ['assets/icons/apple-touch-icon.png', icon(180), 180, 180],
  ['assets/icons/favicon-32.png', icon(32, TIGHT), 32, 32],
  ['assets/icons/favicon-48.png', icon(48, TIGHT), 48, 48],
  ['assets/og.jpg', og, 1200, 630],
];

mkdirSync(resolve(root, 'assets/icons'), { recursive: true });
const browser = await chromium.launch();
for (const [out, html, w, h] of shots) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await page.route(`${HOST}/**`, (route) => {
    const path = new URL(route.request().url()).pathname.slice(1);
    return path === 'page' ? route.fulfill({ contentType: 'text/html', body: html }) : route.fulfill({ path: resolve(root, path) });
  });
  await page.goto(url('page'), { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: resolve(root, out), type: out.endsWith('.jpg') ? 'jpeg' : 'png', quality: out.endsWith('.jpg') ? 85 : undefined });
  await page.close();
  console.log('wrote', out);
}
await browser.close();

execFileSync('python3', ['-c', `
from PIL import Image
Image.open('assets/icons/favicon-48.png').save('favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])
print('wrote favicon.ico')`], { cwd: root, stdio: 'inherit' });

// Renders the home-screen icons, favicon and link-preview image from the
// game's own look: a form with two candles on it and a yellow "sign here"
// flag, and the title card's type over the wide desk render.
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

const font = `@font-face { font-family: 'LF'; font-weight: 100 900;
  src: url('${url('assets/fonts/libre-franklin-latin.woff2')}') format('woff2'); }
  html, body { margin: 0; background: #0A1226; }
  body { font-family: 'LF', sans-serif; }`;

// Square icon, drawn on a 100 x 100 grid: a white form on form blue, a red
// candle, a taller green one and the yellow flag. All of it sits inside the
// middle 80%, so a maskable crop (circle, squircle) never cuts it.
const icon = (size, view = '0 0 100 100') => `<style>html, body { margin: 0; } svg { display: block; }</style>
  <svg width="${size}" height="${size}" viewBox="${view}">
    <rect width="100" height="100" fill="#2347A0"/>
    <rect x="22" y="16" width="54" height="68" fill="#F4F6F8"/>
    <g fill="#B4232C"><rect x="33.5" y="42" width="3" height="34"/><rect x="29" y="49" width="12" height="20"/></g>
    <g fill="#0E7A43"><rect x="53.5" y="23" width="3" height="42"/><rect x="48" y="30" width="14" height="28"/></g>
    <path d="M52 73.5 L60 66 H88 V81 H60 Z" fill="#FFD84A"/>
  </svg>`;

// Browser tabs are tiny and never cropped, so the form fills more of them.
const TIGHT = '14 10 80 80';

// Link preview, 1200x630: the wide desk render on the right, the title card's
// type and its flag on the left.
const og = `<style>${font}
  .o { position: relative; width: 1200px; height: 630px; overflow: hidden; color: #F2F5FA; }
  .o img { position: absolute; right: 0; top: 0; width: 760px; height: 630px; object-fit: cover; object-position: 50% 52%; }
  .o .fade { position: absolute; inset: 0; background: linear-gradient(90deg, #0A1226 37%, rgba(10,18,38,0.7) 52%, rgba(10,18,38,0) 72%); }
  .o .t { position: absolute; left: 72px; top: 50%; transform: translateY(-50%); }
  h1 { margin: 0 0 14px; font-size: 168px; line-height: 1; letter-spacing: -0.055em; font-weight: 850; }
  p { margin: 0 0 40px; font-size: 38px; line-height: 1.3; font-weight: 500; max-width: 520px; }
  b { display: inline-block; padding: 24px 44px 24px 64px; background: #FFD84A; color: #14213A; font-size: 36px; font-weight: 800;
      clip-path: polygon(32px 0, 100% 0, 100% 100%, 32px 100%, 0 50%); }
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

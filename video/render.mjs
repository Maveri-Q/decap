// Renders video.html frame by frame. Usage: node render.mjs stills 2,15,30   |   node render.mjs all
import { createRequire } from 'node:module';
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
const require = createRequire('C:/Users/admin/AppData/Local/npm-cache/_npx/9833c18b2d85bc59/node_modules/');
const { chromium } = require('playwright');

const here = 'C:/Users/admin/Downloads/DECAP/video/';
const tl = JSON.parse(readFileSync(here + 'timeline.json', 'utf8'));
const FPS = 30;
const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('console', (m) => m.type() === 'error' && console.log('page:', m.text()));
page.on('pageerror', (e) => console.log('pageerror:', e.message));
await page.goto('http://127.0.0.1:8811/video/video.html');
await page.evaluate((t) => setup(t), tl);

const [mode, arg] = process.argv.slice(2);
if (mode === 'stills') {
  mkdirSync(here + 'stills', { recursive: true });
  for (const t of arg.split(',').map(Number)) {
    const d = await page.evaluate((t) => frame(t, 0.85), t);
    writeFileSync(`${here}stills/s_${t}.jpg`, Buffer.from(d.split(',')[1], 'base64'));
  }
  console.log('stills done');
} else {
  const total = tl.total + 1.6;
  const n = Math.ceil(total * FPS);
  const from = Number(process.argv[3] || 0), to = Math.min(n, Number(process.argv[4] || n));
  const t0 = Date.now();
  for (let i = from; i < to; i++) {
    const d = await page.evaluate((t) => frame(t, 0.92), i / FPS);
    writeFileSync(`${here}frames/f${String(i).padStart(5, '0')}.jpg`, Buffer.from(d.split(',')[1], 'base64'));
    if (i % 300 === 0) console.log(`frame ${i}/${n}  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  console.log('frames done', n);
}
await browser.close();

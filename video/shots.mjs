// Screenshots of the live DeWEB site (dark mode), for the video.
import { createRequire } from 'node:module';
const require = createRequire('C:/Users/admin/AppData/Local/npm-cache/_npx/9833c18b2d85bc59/node_modules/');
const { chromium } = require('playwright');

const SITE = 'https://1-2-491.tapekit.org/';
const out = new URL('./shots/', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1.5, colorScheme: 'dark' });
await ctx.addInitScript(() => localStorage.setItem('decap:theme', 'dark'));
const page = await ctx.newPage();

async function shot(hash, name, { wait = 5000, fullPage = true, before } = {}) {
  await page.goto(SITE + hash, { waitUntil: 'networkidle' }).catch(() => {});
  await page.waitForTimeout(wait);
  if (before) await before();
  try {
    await page.screenshot({ path: out + name + '.png', fullPage, timeout: 60000, caret: 'hide' });
    console.log('saved', name);
  } catch (e) { console.log('FAILED', name, String(e.message).slice(0, 120)); }
}

await shot('#/', 'arena-top', { wait: 3000, fullPage: false });
await shot('#/b/7', 'crunchy');
await shot('#/b/4', 'sarlock', {
  before: async () => {
    for (const s of await page.$$('summary')) await s.click().catch(() => {});
    await page.waitForTimeout(800);
  },
});
await shot('#/b/1', 'crackme');
await shot('#/leaderboard', 'leaderboard');
await shot('#/testbed', 'testbed');
await browser.close();

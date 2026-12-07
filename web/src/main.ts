import { loadConfig, config } from './config';
import { h, errorBox, themeButton } from './ui';
import { arenaPage } from './pages/arena';
import { bountyPage } from './pages/bounty';
import { leaderboardPage } from './pages/leaderboard';
import { testbedPage } from './pages/testbed';
import { badgePage } from './pages/badge';
import { postPage } from './pages/post';
import { aboutPage } from './pages/about';
import { walletButton } from './wallet';

type Page = (root: HTMLElement, ...args: string[]) => Promise<void> | void;

const routes: [RegExp, Page][] = [
  [/^#?\/?$/, arenaPage],
  [/^#\/b\/(\d+)$/, bountyPage],
  [/^#\/leaderboard$/, leaderboardPage],
  [/^#\/testbed$/, testbedPage],
  [/^#\/badge\/(0x[0-9a-fA-F]{40})\/(\d+)$/, badgePage],
  [/^#\/post$/, postPage],
  [/^#\/about$/, aboutPage],
];

let renderSeq = 0;

async function render(): Promise<void> {
  const root = document.getElementById('app')!;
  const seq = ++renderSeq;
  const hash = location.hash || '#/';
  for (const a of document.querySelectorAll<HTMLAnchorElement>('.top nav a')) {
    a.classList.toggle('active', a.getAttribute('href') === hash || (hash.startsWith('#/b/') && a.getAttribute('href') === '#/'));
  }
  root.replaceChildren();
  for (const [re, page] of routes) {
    const m = hash.match(re);
    if (!m) continue;
    try {
      await page(root, ...m.slice(1));
    } catch (e) {
      if (seq === renderSeq) root.append(errorBox(e));
    }
    window.scrollTo(0, 0);
    return;
  }
  root.append(h('h1', {}, 'Page not found'), h('p', {}, h('a', { href: '#/' }, 'Back to the arena')));
}

async function start(): Promise<void> {
  try {
    await loadConfig();
  } catch (e) {
    document.getElementById('app')!.append(errorBox(e));
    return;
  }
  const c = config();
  if (c.network !== 'xlayer') document.getElementById('banner')!.textContent = c.label;
  document.getElementById('theme')!.append(themeButton());
  document.getElementById('wallet')!.append(walletButton());
  window.addEventListener('hashchange', render);
  await render();
}

start();

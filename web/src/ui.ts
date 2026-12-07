/** Tiny DOM helpers. No framework, to keep the build small for on-chain hosting. */
import { formatEther } from 'viem';
import { config, addressUrl, txUrl } from './config';
import { Status, type Bounty } from './chain';

type Child = Node | string | number | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | ((e: Event) => void) | undefined> = {},
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, ''), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function addr(a: string, name?: string): HTMLElement {
  const url = addressUrl(a);
  const text = name ?? shortAddr(a);
  return url ? h('a', { href: url, target: '_blank', rel: 'noopener', title: a }, text) : h('span', { title: a, class: 'mono' }, text);
}

export function tx(hash: string): HTMLElement {
  const url = txUrl(hash);
  return url ? h('a', { href: url, target: '_blank', rel: 'noopener', class: 'mono' }, shortAddr(hash)) : h('span', { class: 'mono', title: hash }, shortAddr(hash));
}

export function money(wei: bigint): string {
  const v = Number(formatEther(wei));
  const s = v === 0 ? '0' : v < 0.0001 ? v.toExponential(2) : v.toLocaleString('en-US', { maximumFractionDigits: 5 });
  return `${s} ${config().nativeSymbol}`;
}

export function when(unix: bigint | number): string {
  const d = new Date(Number(unix) * 1000);
  return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

export function timeLeft(deadline: bigint): string {
  const s = Number(deadline) - Math.floor(Date.now() / 1000);
  if (s <= 0) return 'ended';
  const d = Math.floor(s / 86400);
  const hr = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${hr}h left` : hr > 0 ? `${hr}h ${m}m left` : `${m}m left`;
}

export function statusOf(b: Bounty): { text: string; cls: string } {
  if (b.status === Status.OPEN && Number(b.deadline) < Date.now() / 1000) return { text: 'Ended, not closed yet', cls: 'ended' };
  return (
    {
      [Status.OPEN]: { text: 'Open', cls: 'open' },
      [Status.PENDING]: { text: 'Cracked, payout pending', cls: 'pending' },
      [Status.CRACKED]: { text: 'Cracked', cls: 'cracked' },
      [Status.SURVIVED]: { text: 'Survived', cls: 'survived' },
      [Status.NONE]: { text: 'Unknown', cls: '' },
    } as const
  )[b.status];
}

export function pill(b: Bounty): HTMLElement {
  const s = statusOf(b);
  return h('span', { class: `pill ${s.cls}` }, s.text);
}

export function loading(_text = 'Reading from X Layer', kind: 'table' | 'cards' | 'hero' = 'table'): HTMLElement {
  return skeleton(kind);
}

export function errorBox(e: unknown): HTMLElement {
  return h('div', { class: 'error' }, 'Could not read the chain: ', String(e instanceof Error ? e.message : e).slice(0, 300));
}

export function hexToBits(hex: string, n: number): number[] {
  const clean = hex.replace(/^0x/, '');
  const bits: number[] = [];
  for (let i = 0; i < n; i++) {
    const byte = parseInt(clean.slice(2 * (i >> 3), 2 * (i >> 3) + 2) || '0', 16);
    bits.push((byte >> (i & 7)) & 1);
  }
  return bits;
}

export function bitsToHex(bits: number[]): `0x${string}` {
  const bytes = new Uint8Array(Math.ceil(bits.length / 8));
  bits.forEach((b, i) => {
    if (b) bytes[i >> 3]! |= 1 << (i & 7);
  });
  return `0x${[...bytes].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

/* Icons: simple 24px line drawings, drawn for DECAP. */
const ICONS: Record<string, string> = {
  chip: '<rect x="6" y="6" width="12" height="12" rx="2.5"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4"/>',
  flask: '<path d="M9.5 3h5M10.5 3v6L5 18.5A1.7 1.7 0 0 0 6.5 21h11a1.7 1.7 0 0 0 1.5-2.5L13.5 9V3"/><path d="M7.5 15h9"/>',
  upload: '<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  book: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5zM20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z"/>',
  person: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  bot: '<rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4v4M9.5 13h.01M14.5 13h.01M9.5 16.5h5"/><circle cx="12" cy="3.5" r="1"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3M12 15v2"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l2 2M14 9l2 2"/>',
  seal: '<path d="M9 4 7.5 20M16.5 4 15 20M4.5 9h16M3.5 15h16"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  shield: '<path d="M12 3 5 6v5.5c0 4.5 3 7.7 7 9.5 4-1.8 7-5 7-9.5V6z"/><path d="m9 12 2 2 4-4"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  bolt: '<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/>',
};

export function icon(name: keyof typeof ICONS | string, size = 20): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', String(size));
  s.setAttribute('height', String(size));
  s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.7');
  s.setAttribute('stroke-linecap', 'round');
  s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  s.classList.add('icon');
  s.innerHTML = ICONS[name] ?? ICONS.info!;
  return s;
}

/** Page header: a soft icon tile, the title and one line about the page. */
export function pageHead(iconName: string, title: string, lede: string | Node, tone: 'lav' | 'mint' | 'peach' = 'lav'): HTMLElement {
  return h('header', { class: 'pagehead' }, h('span', { class: `tile big ${tone}` }, icon(iconName, 28)), h('div', {}, h('h1', {}, title), h('p', { class: 'lede' }, lede)));
}

/** A short explanation with an icon, instead of a plain grey paragraph. */
export function callout(iconName: string, ...children: (Child | Child[])[]): HTMLElement {
  return h('div', { class: 'callout glass' }, h('span', { class: 'tile' }, icon(iconName, 18)), h('div', {}, ...children));
}

/** Section heading with a small icon tile. */
export function sectionHead(iconName: string, title: string, tone: 'lav' | 'mint' | 'peach' = 'lav'): HTMLElement {
  return h('h2', { class: 'withicon' }, h('span', { class: `tile ${tone}` }, icon(iconName, 16)), title);
}

/** Grey shimmering placeholders shown while the chain is read. */
export function skeleton(kind: 'table' | 'cards' | 'hero' = 'table'): HTMLElement {
  const bar = (w: string, hgt = 14) => h('span', { class: 'skel', style: `width:${w};height:${hgt}px` });
  if (kind === 'hero')
    return h(
      'div',
      { class: 'hero', 'aria-busy': 'true', 'aria-label': 'Reading from X Layer' },
      h('div', {}, bar('80%', 56), bar('64%', 56), bar('40%', 56), h('div', { style: 'height:18px' }), bar('90%'), bar('85%'), bar('60%')),
      h('div', { class: 'stage' }, h('span', { class: 'skel chipskel' })),
    );
  if (kind === 'cards')
    return h('div', { class: 'grid2', 'aria-busy': 'true', 'aria-label': 'Reading from X Layer' }, [1, 2].map(() => h('div', { class: 'card' }, bar('40%', 18), bar('90%'), bar('75%'), bar('82%'))));
  return h(
    'div',
    { class: 'glass skeltable', 'aria-busy': 'true', 'aria-label': 'Reading from X Layer' },
    [1, 2, 3, 4, 5].map(() => h('div', { class: 'skelrow' }, bar('8%'), bar('26%'), bar('14%'), bar('18%'), bar('20%'))),
  );
}

/** Light/dark switch. The choice is saved in this browser; until then the device setting wins. */
export function themeButton(): HTMLElement {
  const btn = h('button', { class: 'themebtn', type: 'button' });
  const paint = () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    btn.replaceChildren(icon(dark ? 'sun' : 'moon', 18));
    btn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
    btn.title = dark ? 'Light mode' : 'Dark mode';
  };
  btn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('decap:theme', next);
    } catch {
      /* Not saved; it still switches for this visit. */
    }
    paint();
    window.dispatchEvent(new Event('themechange'));
  });
  paint();
  return btn;
}

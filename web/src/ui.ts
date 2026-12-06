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

export function loading(text = 'Reading from the chain…'): HTMLElement {
  return h('p', { class: 'muted' }, text);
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

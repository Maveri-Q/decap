import type { Address } from 'viem';
import { certificationOf, LABELS } from '../chain';
import { chipInfo, config, winnerTag } from '../config';
import { h, loading, money, shortAddr } from '../ui';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function badgePage(root: HTMLElement, processor: string, idStr: string): Promise<void> {
  const id = BigInt(idStr);
  const info = chipInfo(processor, id);
  const name = info?.name ?? `Chip #${id}`;
  root.append(h('h1', {}, `Badge: ${name}`));
  const wait = loading();
  root.append(wait);
  const r = await certificationOf(processor as Address, id);
  wait.remove();
  if (r.bountyId === 0n) {
    root.append(h('p', {}, 'This chip has no finished bounty yet, so it has no badge.'));
    return;
  }
  const days = Number(r.end - r.start) / 86400;
  const headline = r.cracked ? `CRACKED in ${r.blocksToSolve} blocks` : `SURVIVED ${days < 1 ? `${Math.round(days * 24)} hours` : `${days.toFixed(1)} days`}`;
  const sub = r.cracked ? `by ${shortAddr(r.winner)}, ${winnerTag(r.winner, r.winnerLabel, LABELS)}` : `${r.commits} commits, ${r.wrongReveals} wrong reveals`;
  const color = r.cracked ? '#a1281f' : '#1f4fa1';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="180" viewBox="0 0 360 180" font-family="system-ui, sans-serif">
  <rect width="360" height="180" rx="12" fill="#fff" stroke="${color}" stroke-width="3"/>
  <text x="20" y="34" font-size="15" font-weight="800" letter-spacing="2" fill="#1b1b1b">DECAP</text>
  <text x="340" y="34" font-size="12" text-anchor="end" fill="#6b6b6b">Bounty #${r.bountyId} · ${config().network === 'xlayer' ? 'X Layer' : 'TEST CHAIN'}</text>
  <text x="20" y="70" font-size="18" fill="#1b1b1b">${esc(name)}</text>
  <text x="20" y="108" font-size="24" font-weight="700" fill="${color}">${esc(headline)}</text>
  <text x="20" y="134" font-size="14" fill="#1b1b1b">${esc(sub)}</text>
  <text x="340" y="70" font-size="12" text-anchor="end" fill="#6b6b6b">Strength score</text>
  <text x="340" y="92" font-size="20" font-weight="700" text-anchor="end" fill="#1b1b1b">${r.hiddenBits} bits</text>
  <text x="20" y="160" font-size="12" fill="#6b6b6b">${r.hiddenBits} of ${r.answerBits} answer bits still hidden at the end · prize ${esc(money(r.prize))}${r.hintsStopped ? ' · hints stopped' : ''}</text>
</svg>`;
  const json = JSON.stringify(
    {
      chain: config().chainId,
      arena: config().arena,
      processor,
      circuitId: id.toString(),
      record: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'bigint' ? v.toString() : v])),
      source: 'certificationOf(processor, circuitId) on the DECAP arena contract',
    },
    null,
    2,
  );
  const preview = h('div', { class: 'badge-preview' });
  preview.innerHTML = svg;
  const dl = (data: string, type: string, file: string) => {
    const a = h('a', { href: URL.createObjectURL(new Blob([data], { type })), download: file }, `Download ${file}`);
    return a;
  };
  root.append(
    h('p', { class: 'lede' }, 'A badge is read straight from the arena contract. Anyone can check it by calling certificationOf on-chain. The strength score is how many answer bits were still hidden when the chip fell, or at the deadline if it survived.'),
    preview,
    h('p', { class: 'row' }, dl(svg, 'image/svg+xml', `decap-badge-${id}.svg`), dl(json, 'application/json', `decap-badge-${id}.json`)),
    h('p', {}, h('a', { href: `#/b/${r.bountyId}` }, `See bounty #${r.bountyId}`)),
    h('pre', { class: 'out' }, json),
  );
}

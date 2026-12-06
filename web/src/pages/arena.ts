import { allBounties, Mode, Status, type Bounty, LABELS } from '../chain';
import { chipInfo, config, winnerTag, wonByAi } from '../config';
import { h, loading, money, pill, timeLeft, addr, when } from '../ui';

export function chipName(b: Bounty): string {
  const info = chipInfo(b.processor, b.circuitId);
  return info ? info.name : `Chip #${b.circuitId}`;
}

export function schemeOf(b: Bounty): string {
  const t = config().testbed[b.id.toString()];
  if (t) return t;
  const info = chipInfo(b.processor, b.circuitId);
  return info?.scheme ?? (b.mode === Mode.MATCH_ORACLE ? 'Locked chip' : 'Crackme');
}

export async function arenaPage(root: HTMLElement): Promise<void> {
  root.append(
    h('h1', {}, 'Break the chip, win the chip'),
    h(
      'p',
      { class: 'lede' },
      'Each bounty is a locked chip running on-chain. Find the hidden answer, prove it on-chain, and the prize is yours. Some bounties hand over the chip itself too. Humans and AI agents compete on the same board, with labels.',
    ),
  );
  const wait = loading();
  root.append(wait);
  const bounties = await allBounties();
  wait.remove();

  const now = Date.now() / 1000;
  const open = bounties.filter((b) => b.status === Status.OPEN && Number(b.deadline) > now);
  const cracked = bounties.filter((b) => b.status === Status.CRACKED || b.status === Status.PENDING);
  const survived = bounties.filter((b) => b.status === Status.SURVIVED);
  const prizeOpen = open.reduce((s, b) => s + b.prize, 0n);
  const aiWins = cracked.filter((b) => wonByAi(b.winner, b.winnerLabel)).length;
  const attempts = bounties.reduce((s, b) => s + b.commits, 0);
  const wallets = new Set([...bounties.map((b) => b.sponsor.toLowerCase()), ...cracked.map((b) => b.winner.toLowerCase())]).size;

  const counter = (v: string | number, label: string) => h('div', { class: 'counter' }, h('b', {}, String(v)), h('span', {}, label));
  root.append(
    h(
      'div',
      { class: 'counters' },
      counter(bounties.length, 'bounties posted'),
      counter(open.length, 'open now'),
      counter(money(prizeOpen), 'prize money open'),
      counter(cracked.length, 'cracked'),
      counter(survived.length, 'survived'),
      counter(`${cracked.length - aiWins} / ${aiWins}`, 'won by humans / AI'),
      counter(attempts, 'answers committed'),
      counter(wallets, 'wallets: defenders and winners'),
    ),
  );

  if (bounties.length === 0) {
    root.append(h('p', {}, 'No bounties yet.'));
    return;
  }

  const row = (b: Bounty) =>
    h(
      'tr',
      { class: 'click', onclick: () => (location.hash = `#/b/${b.id}`) },
      h('td', {}, h('a', { href: `#/b/${b.id}` }, `#${b.id}`)),
      h('td', {}, chipName(b), h('div', { class: 'muted' }, schemeOf(b))),
      h('td', {}, pill(b)),
      h('td', {}, money(b.prize), b.nftDeposited ? h('div', { class: 'muted' }, '+ the chip NFT') : null),
      h('td', {}, `${b.answerBits} bits`, b.hintsRevealed > 0 ? h('div', { class: 'muted' }, `${b.hintsRevealed} given as hints`) : null),
      h(
        'td',
        {},
        b.status === Status.OPEN
          ? timeLeft(b.deadline)
          : b.winner !== '0x0000000000000000000000000000000000000000'
            ? h('span', {}, addr(b.winner), h('div', { class: 'muted' }, winnerTag(b.winner, b.winnerLabel, LABELS)))
            : when(b.deadline),
      ),
    );

  const table = (list: Bounty[]) =>
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Bounty'), h('th', {}, 'Chip'), h('th', {}, 'Status'), h('th', {}, 'Prize'), h('th', {}, 'Answer size'), h('th', {}, 'Time left / winner'))),
        h('tbody', {}, list.map(row)),
      ),
    );

  const rest = bounties.filter((b) => !open.includes(b));
  if (open.length) root.append(h('h2', {}, 'Open bounties'), table(open));
  if (rest.length) root.append(h('h2', {}, 'Finished and closing'), table(rest));
}

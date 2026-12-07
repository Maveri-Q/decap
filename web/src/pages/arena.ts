import { allBounties, cachedBounties, snapshotBounties, bountiesKey, Mode, Status, type Bounty, LABELS } from '../chain';
import { chipInfo, config, winnerTag, wonByAi } from '../config';
import { h, loading, money, pill, timeLeft, addr, when, callout, sectionHead } from '../ui';
import { mountChip } from '../chip3d';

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

/** Seconds until the bounty's next hint, or null when no more hints will come. */
function nextHintIn(b: Bounty): number | null {
  if (!b.hintCount || b.hintsLate || b.hintsRevealed >= b.hintCount) return null;
  return Number(b.start) + (b.hintsRevealed + 1) * b.hintInterval - Date.now() / 1000;
}

function clock(s: number): string {
  if (s <= 0) return 'any second';
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

/** Hero: the open chip that is losing bits right now, as a slowly turning 3D chip. */
function hero(bounties: Bounty[], tag: HTMLElement): HTMLElement {
  const now = Date.now() / 1000;
  const live = bounties.filter((b) => b.status === Status.OPEN && Number(b.deadline) > now);
  const f = live.find((b) => nextHintIn(b) !== null) ?? live[0];
  const words = h(
    'div',
    {},
    tag,
    h('h1', {}, 'A locked chip. A hidden answer. Find it first.'),
    h(
      'p',
      { class: 'lede' },
      f
        ? nextHintIn(f) !== null
          ? `${chipName(f)} has ${(chipInfo(f.processor, f.circuitId)?.gates ?? 0).toLocaleString()} gates and a ${f.answerBits}-bit answer. Every ${Math.round(f.hintInterval / 60)} minutes one bit goes public, and our SAT bot tries again. Beat it and win ${money(f.prize)}.`
          : `${chipName(f)} hides a ${f.answerBits}-bit answer. Find it, prove it on X Layer, and win ${money(f.prize)}.`
        : 'Each chip hides an answer. Prove it on X Layer and the prize is yours.',
    ),
    h(
      'div',
      { class: 'row' },
      f ? h('a', { class: 'btn primary', href: `#/b/${f.id}` }, 'Open the attack lab') : null,
      h('a', { class: 'btn', href: '#/about' }, 'How it works'),
    ),
  );
  if (!f) return h('section', { class: 'hero' }, words);

  const bits = Array.from({ length: f.hintsRevealed }, (_, i) => Number((f.revealedBits >> BigInt(i)) & 1n));
  const canvas = h('canvas', { 'aria-label': `A 3D model of ${chipName(f)}. Each square on top is one answer bit. Lit squares are the ${bits.length} bits made public so far.` });
  const timer = h('b', {}, '');
  const tick = () => {
    if (!timer.isConnected && timer.textContent) return clearInterval(iv);
    const s = nextHintIn(f);
    timer.textContent = s === null ? timeLeft(f.deadline) : clock(s);
  };
  const iv = setInterval(tick, 1000);
  tick();
  const stage = h(
    'div',
    { class: 'stage' },
    canvas,
    h('div', { class: 'float glass f1' }, timer, nextHintIn(f) !== null ? 'until the next bit goes public' : 'to crack it'),
    h('div', { class: 'float glass f2' }, h('b', {}, `${f.answerBits - f.hintsRevealed} of ${f.answerBits}`), 'bits still hidden'),
  );
  mountChip(canvas, f.answerBits, bits).catch(() => canvas.remove());
  return h('section', { class: 'hero' }, words, stage);
}

const ago = (at: number) => {
  const m = Math.round((Date.now() - at) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

/** The small tag above the headline: says whether the numbers are live or an earlier reading. */
function liveTag(state: 'busy' | 'live' | 'stale', at = Date.now()): HTMLElement {
  const text = state === 'live' ? 'Live from X Layer' : state === 'busy' ? `Reading from ${ago(at)}. Updating from X Layer…` : `Could not reach X Layer. This reading is from ${ago(at)}. Reload to try again.`;
  return h('span', { class: `livetag glass ${state}`, role: 'status' }, h('i', {}), text);
}

export async function arenaPage(root: HTMLElement): Promise<void> {
  // Show the last reading (saved in this browser, or shipped with the site) at once,
  // then swap in the fresh one if anything changed.
  const hash = location.hash;
  const here = () => location.hash === hash || (hash === '' && location.hash === '#/');
  const wait = loading(undefined, 'hero');
  root.append(wait);
  const cached = cachedBounties() ?? (await snapshotBounties());
  if (cached && here()) {
    wait.remove();
    draw(root, cached.list, liveTag('busy', cached.at));
  }
  let fresh: Bounty[];
  try {
    fresh = await allBounties(cached?.list.length ?? 0);
  } catch (e) {
    if (!cached || !here()) throw e;
    root.querySelector('.livetag')?.replaceWith(liveTag('stale', cached.at));
    return;
  }
  if (!here()) return;
  if (cached && bountiesKey(cached.list) === bountiesKey(fresh)) {
    root.querySelector('.livetag')?.replaceWith(liveTag('live'));
    return;
  }
  root.replaceChildren();
  draw(root, fresh, liveTag('live'));
}

function draw(root: HTMLElement, bounties: Bounty[], tag: HTMLElement): void {
  root.append(hero(bounties, tag));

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
      counter(cracked.length - aiWins, 'cracked by people'),
      counter(aiWins, 'cracked by AI bots'),
      counter(attempts, 'answers sent in'),
      counter(wallets, 'wallets that posted or won'),
    ),
  );
  if (cracked.length && cracked.length === aiWins)
    root.append(
      callout(
        'bot',
        `No person has cracked a chip yet. ${aiWins === 1 ? 'The one crack so far was' : aiWins === 2 ? 'Both cracks so far were' : `All ${aiWins} cracks so far were`} made by our own AI bots, to prove the arena works end to end. The open chips are waiting for the first human winner.`,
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
  if (open.length) root.append(sectionHead('chip', 'Open bounties'), table(open));
  if (rest.length) root.append(sectionHead('trophy', 'Finished and closing', 'mint'), table(rest));
}

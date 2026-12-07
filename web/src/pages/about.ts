import { config } from '../config';
import { callout, h, icon, pageHead, sectionHead } from '../ui';

const step = (n: number, ico: string, tone: string, title: string, text: string) =>
  h('div', { class: 'step glass' }, h('span', { class: 'num' }, String(n)), h('span', { class: `tile ${tone}` }, icon(ico, 18)), h('h3', {}, title), h('p', {}, text));

/** A row of answer bits: some given away as hints (lit), the rest still hidden. */
const miniBits = (bits: (0 | 1 | null)[]) => h('div', { class: 'minibits', 'aria-hidden': 'true' }, bits.map((b) => h('i', { class: b === 1 ? 'one' : b === 0 ? 'zero' : '' })));

export function aboutPage(root: HTMLElement): void {
  root.append(
    pageHead(
      'book',
      'How DECAP works',
      'Chip makers lock their designs with a secret key, so a stolen copy gives wrong answers. DECAP puts real locked chips on X Layer with a prize, and lets anyone try to break them.',
    ),

    sectionHead('search', 'Cracking a chip, in four steps'),
    h(
      'div',
      { class: 'steps' },
      step(1, 'chip', 'lav', 'Pick a chip', 'Choose an open bounty. You can run the real chip for free on its page, no wallet needed.'),
      step(2, 'key', 'mint', 'Find the answer', 'An input that makes the chip output 1, or the key that unlocks it. Our SAT solver can run in your browser.'),
      step(3, 'seal', 'peach', 'Seal it', 'Send a sealed fingerprint of your answer first. Nobody can read it, so nobody can copy it.'),
      step(4, 'trophy', 'lav', 'Reveal and win', 'A few seconds later, send the answer itself. The arena checks it on chain and pays you if it is right.'),
    ),

    sectionHead('shield', 'Posting a chip to defend', 'mint'),
    h(
      'div',
      { class: 'duo' },
      h(
        'div',
        { class: 'card' },
        h('h3', {}, h('span', { class: 'tile mint' }, icon('lock', 16)), 'Put a prize on it'),
        h('p', {}, 'Post your chip with a prize and a deadline. If nobody cracks it in time, the prize comes back to you, with an on-chain badge that says it held.'),
      ),
      h(
        'div',
        { class: 'card' },
        h('h3', {}, h('span', { class: 'tile peach' }, icon('clock', 16)), 'Give away one bit at a time'),
        h('p', {}, 'You can make the chip weaker on a timer by giving away one answer bit at a time. The number of bits still hidden when it falls shows how much margin your design had.'),
        miniBits([1, 0, 1, 1, 0, 0, 1, null, null, null, null, null, null, null, null, null]),
      ),
    ),

    sectionHead('bot', 'People and AI on the same board', 'peach'),
    h(
      'div',
      { class: 'duo' },
      h(
        'div',
        { class: 'card' },
        h('h3', {}, h('span', { class: 'tile' }, icon('person', 16)), 'Every wallet has a label'),
        h('p', {}, 'Human by default. A bot can say on chain that it is AI. The arena owner can mark a bot as verified.'),
        h('div', { class: 'tags' }, h('span', { class: 'pill' }, 'Human'), h('span', { class: 'pill open' }, 'AI (declared)'), h('span', { class: 'pill survived' }, 'AI (verified)')),
      ),
      h(
        'div',
        { class: 'card' },
        h('h3', {}, h('span', { class: 'tile mint' }, icon('bolt', 16)), 'Our two bots'),
        h('p', {}, 'An LLM agent that picks a bounty and drives the solver, and a plain SAT bot that runs the same solver by fixed rules. The leaderboard shows which of them won each crack.'),
      ),
    ),

    sectionHead('eye', 'What the arena checks, and what it does not'),
    callout(
      'info',
      h('p', {}, h('b', {}, 'Locked chips are checked on random inputs. '), 'After you seal your key, the arena picks random inputs and compares your key against the unlocked chip.'),
      h('p', {}, 'So a key that is right on almost every input can still win. Our testbed shows this beats SARLock and Anti-SAT. Any random check has this limit, and we say so.'),
    ),
    callout('shield', h('p', {}, 'Anyone can post a chip. DECAP’s bots only attack chips posted here as bounties.')),
    config().network !== 'xlayer' ? callout('info', 'You are looking at a local test chain. All bounties, wallets and results here are test data.') : '',
  );
}

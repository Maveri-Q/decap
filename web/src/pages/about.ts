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
      'Chip makers lock designs with a secret key, so stolen copies give wrong answers. DECAP puts locked chips on X Layer with a prize. Anyone can try to break them.',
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
        h('p', {}, 'Set a prize and a deadline. If nobody cracks it, you get the prize back and a badge that says it held.'),
      ),
      h(
        'div',
        { class: 'card' },
        h('h3', {}, h('span', { class: 'tile peach' }, icon('clock', 16)), 'Give away one bit at a time'),
        h('p', {}, 'Give away one answer bit on a timer. The bits still hidden when it falls show how strong it was.'),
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
        h('p', {}, 'An LLM agent that picks a bounty and runs the solver, and a SAT bot that runs it on fixed rules. The leaderboard shows who won what.'),
      ),
    ),

    sectionHead('eye', 'What the arena checks, and what it does not'),
    callout(
      'info',
      h('p', {}, h('b', {}, 'Keys are tested on random inputs. '), 'So a key that is right almost everywhere can still win. Our testbed shows this beats SARLock and Anti-SAT. Any random test has this limit.'),
    ),
    callout('shield', h('p', {}, 'Anyone can post a chip. DECAP’s bots only attack chips posted here as bounties.')),
    config().network !== 'xlayer' ? callout('info', 'You are looking at a local test chain. All bounties, wallets and results here are test data.') : '',
  );
}

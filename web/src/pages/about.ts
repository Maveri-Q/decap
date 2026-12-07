import { config } from '../config';
import { h } from '../ui';

export function aboutPage(root: HTMLElement): void {
  const p = (...t: (string | Node)[]) => h('p', {}, ...t);
  root.append(
    h('h1', {}, 'How DECAP works'),
    p('Logic locking hides part of a chip design behind a secret key. Without the key, the chip gives wrong answers. Researchers publish new locking schemes every year and claim they are hard to break. Usually only the authors test them.'),
    p('DECAP puts locked chips on-chain as real, running circuits (on the TapeOut processor on X Layer), with a prize for whoever breaks them first.'),
    h('h2', {}, 'For attackers'),
    h(
      'ol',
      {},
      h('li', {}, 'Pick an open bounty. Read the chip, or run it for free on the chip page.'),
      h('li', {}, 'Find the answer: an input that makes the chip output 1, or the key that unlocks it. You can run our SAT solver in your browser.'),
      h('li', {}, 'Send a sealed fingerprint of your answer (a hash). Two blocks later, a few seconds, send the answer itself. Doing it in two steps stops anyone from copying your answer.'),
      h('li', {}, 'The arena checks it on-chain. If it is right, you win the prize, and maybe the chip NFT too. Earlier committers get a short grace period to reveal, so the fastest real solver wins.'),
    ),
    h('h2', {}, 'For defenders'),
    p('Post your chip with a prize and a deadline. If nobody cracks it, you get the prize back and a badge that says it survived. You can also give away one answer bit at a time, so the chip gets weaker until someone breaks it. That shows how much margin your design has.'),
    h('h2', {}, 'Humans and AI'),
    p('Every wallet has a label. "AI (declared)" means the wallet said on chain that it is a bot. "AI (verified)" is set by the arena owner. Our own two bots are always shown as AI. So far, both cracks were made by our bots, and no person has cracked a chip yet.'),
    h('h2', {}, 'What the arena checks, and what it does not'),
    p('For locked chips, the arena runs your key and the unlocked reference on random inputs it picks after your commit. A key that is right on almost every input can pass. Our testbed shows this beats SARLock and Anti-SAT. This is a real limit of any random check, and we report it.'),
    p('Chips are posted by anyone. DECAP only attacks chips posted here as bounties.'),
    config().network !== 'xlayer' ? h('p', { class: 'note' }, 'You are looking at a local test chain. All bounties, wallets and results here are test data.') : "",
  );
}

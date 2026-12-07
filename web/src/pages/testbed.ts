import { getBounty, getRecord, LABELS, Status } from '../chain';
import { config as cfgOf } from '../config';

/** Our own bots by name; anyone else by their on-chain label. */
const botOrLabel = (winner: string, label: number) => {
  const bot = cfgOf().bots[winner.toLowerCase()];
  return bot ? (bot.kind === 'llm-agent' ? 'Our LLM agent (AI)' : 'Our SAT bot (AI)') : (LABELS[label] ?? '');
};
import { config } from '../config';
import { callout, h, loading, pageHead, pill, sectionHead, tx } from '../ui';
import { loadRuns } from './bounty';

export async function testbedPage(root: HTMLElement): Promise<void> {
  root.append(
    pageHead('flask', 'Testbed', 'Three locking schemes from research papers, put on the same small chip (an 8-bit ALU) and attacked by the same bot.', 'peach'),
    h(
      'div',
      { class: 'duo' },
      callout('key', h('p', {}, h('b', {}, 'RLL falls fast. '), 'The plain SAT attack finds its key in under a second.')),
      callout('shield', h('p', {}, h('b', {}, 'SARLock and Anti-SAT hold, '), 'as their papers say. The exact attack is still running after 10 minutes.')),
      callout('bolt', h('p', {}, h('b', {}, 'But an almost-right key wins. '), 'Each wrong key breaks only a few inputs, and the arena checks random inputs. So a fast, approximate attack cracks both.')),
    ),
  );
  const ids = Object.keys(config().testbed);
  if (!ids.length) {
    root.append(h('p', {}, 'The testbed chips are not posted on this network yet.'));
    return;
  }
  const wait = loading();
  root.append(wait);
  const runs = await loadRuns();
  const rows = await Promise.all(
    ids.map(async (id) => {
      const b = await getBounty(BigInt(id));
      const rec = b.status === Status.CRACKED ? await getRecord(b.id) : null;
      const run = runs.find((r) => r.log.bountyId === id && r.log.outcome !== 'error');
      return { id, scheme: config().testbed[id]!, b, rec, run };
    }),
  );
  wait.remove();
  root.append(
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Scheme'), h('th', {}, 'Key bits'), h('th', {}, 'Status'), h('th', {}, 'Cracked by'), h('th', {}, 'Blocks to crack'), h('th', {}, 'Strength score'), h('th', {}, 'Key type'), h('th', {}, 'Reveal tx'))),
        h(
          'tbody',
          {},
          rows.map(({ id, scheme, b, rec, run }) =>
            h(
              'tr',
              { class: 'click', onclick: () => (location.hash = `#/b/${id}`) },
              h('td', {}, h('a', { href: `#/b/${id}` }, scheme)),
              h('td', {}, String(b.answerBits)),
              h('td', {}, pill(b)),
              h('td', {}, rec ? botOrLabel(rec.winner, rec.winnerLabel) : b.status === Status.PENDING ? `${botOrLabel(b.winner, b.winnerLabel)} (pending)` : '–'),
              h('td', {}, rec ? String(rec.blocksToSolve) : '–'),
              h('td', {}, rec ? `${rec.hiddenBits} bits` : '–'),
              h('td', {}, run?.log.exact === true ? 'Exact' : run?.log.exact === false ? 'Approximate' : '–'),
              h('td', {}, (() => {
                const t = run?.log.steps.find((s) => s.step === 'reveal' && s.tx)?.tx;
                return t ? tx(t) : '–';
              })()),
            ),
          ),
        ),
      ),
    ),
    sectionHead('clock', 'Measured on a laptop', 'mint'),
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Chip'), h('th', {}, 'Exact SAT attack'), h('th', {}, 'Approximate attack'), h('th', {}, 'Wrong inputs with that key'))),
        h(
          'tbody',
          {},
          h('tr', {}, h('td', {}, 'RLL, 32-bit key'), h('td', {}, 'Cracked: 9 DIPs, under 1 s'), h('td', {}, 'Same (ends exact)'), h('td', {}, '0 of 262,144')),
          h('tr', {}, h('td', {}, 'SARLock + RLL, 16 + 16'), h('td', {}, 'Held: not done after 10 min'), h('td', {}, 'Cracked: 0.6 s'), h('td', {}, '4 of 262,144')),
          h('tr', {}, h('td', {}, 'Anti-SAT + RLL, 16 + 32'), h('td', {}, 'Held: not done after 10 min'), h('td', {}, 'Cracked: 0.3 s'), h('td', {}, '2 of 262,144')),
        ),
      ),
    ),
    h(
      'div',
      {},
      callout('info', 'A DIP is one step of the SAT attack: an input that tells two remaining keys apart. Full method, sources and the differences from each paper are in docs/TESTBED.md in the repo. You can run the same attacks on each chip page, in your browser.'),
    ),
  );
}

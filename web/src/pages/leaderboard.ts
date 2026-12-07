import type { Address } from 'viem';
import { allBounties, defenderStats, getRecord, labelOf, LABELS, Status } from '../chain';
import { config } from '../config';
import { addr, callout, h, loading, money, pageHead, sectionHead } from '../ui';
import { loadRuns } from './bounty';

const kindOf = (a: string) => config().bots[a.toLowerCase()]?.kind;

interface Solver {
  who: Address;
  wins: number;
  prize: bigint;
  label: number;
}

export async function leaderboardPage(root: HTMLElement): Promise<void> {
  root.append(
    pageHead('trophy', 'Leaderboard', 'Who cracked what, and which chips held. People and AI bots are counted apart.'),
  );
  const wait = loading();
  root.append(wait);
  const bounties = await allBounties();
  const won = bounties.filter((b) => b.status === Status.CRACKED || b.status === Status.PENDING);

  const solvers = new Map<string, Solver>();
  for (const b of won) {
    const k = b.winner.toLowerCase();
    const s = solvers.get(k) ?? { who: b.winner, wins: 0, prize: 0n, label: b.winnerLabel };
    s.wins++;
    if (b.status === Status.CRACKED) s.prize += b.prize;
    solvers.set(k, s);
  }
  // Current label (a wallet may have declared after an early win).
  await Promise.all([...solvers.values()].map(async (s) => (s.label = await labelOf(s.who))));

  const sponsors = [...new Set(bounties.map((b) => b.sponsor.toLowerCase()))] as Address[];
  const defenders = await Promise.all(sponsors.map(async (a) => ({ who: a, ...(await defenderStats(a)) })));
  // Agent wins where the LLM failed and fixed code finished: the run logs say so.
  const runs = await loadRuns();
  const fixedFinish = new Set(runs.filter((r) => r.log.bot === 'decap-agent' && r.log.fallback && (r.log.outcome === 'cracked' || r.log.outcome === 'pending')).map((r) => r.log.bountyId));
  const records = new Map((await Promise.all(bounties.filter((b) => b.status === Status.CRACKED).map(async (b) => [b.id, await getRecord(b.id)] as const))));
  wait.remove();

  // Season split: humans vs AI.
  const seasons = [...new Set(bounties.map((b) => b.season))].sort((a, b) => a - b);
  root.append(
    sectionHead('bot', 'People vs AI, by season'),
    callout(
      'info',
      h('p', {}, h('b', {}, 'LLM agent: '), 'our bot where an AI model picks the bounty and drives the tools.'),
      h('p', {}, h('b', {}, 'SAT baseline: '), 'the same solver, run by fixed rules. In both, the SAT solver does the actual cracking.'),
    ),
    (() => {
      const n = won.filter((b) => b.winnerLabel === 0 && kindOf(b.winner)).length;
      return n ? callout('bot', `${n} of our bot wins ${n === 1 ? 'shows' : 'show'} as Human on chain: the bot wallet had not declared itself as AI yet. We count ${n === 1 ? 'it' : 'them'} as AI here.`) : '';
    })(),
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Season'), h('th', {}, 'Bounties'), h('th', {}, 'People'), h('th', {}, 'LLM agent'), h('th', {}, 'SAT baseline'), h('th', {}, 'Other AI'), h('th', {}, 'Survived'), h('th', {}, 'Fastest crack'))),
        h(
          'tbody',
          {},
          seasons.map((s) => {
            const in_ = bounties.filter((b) => b.season === s);
            const w = in_.filter((b) => b.status === Status.CRACKED || b.status === Status.PENDING);
            return h(
              'tr',
              {},
              h('td', {}, String(s)),
              h('td', {}, String(in_.length)),
              h('td', {}, String(w.filter((b) => b.winnerLabel === 0 && !kindOf(b.winner)).length)),
              h('td', {}, (() => {
                const a = w.filter((b) => kindOf(b.winner) === 'llm-agent');
                const fb = a.filter((b) => fixedFinish.has(b.id.toString())).length;
                return fb ? `${a.length} (${fb} finished by fixed code)` : String(a.length);
              })()),
              h('td', {}, String(w.filter((b) => kindOf(b.winner) === 'sat-baseline').length)),
              h('td', {}, String(w.filter((b) => b.winnerLabel > 0 && !kindOf(b.winner)).length)),
              h('td', {}, String(in_.filter((b) => b.status === Status.SURVIVED).length)),
              h('td', {}, (() => {
                const done = in_.map((b) => records.get(b.id)).filter((r) => r !== undefined);
                if (!done.length) return '–';
                const best = done.reduce((x, y) => (y.blocksToSolve < x.blocksToSolve ? y : x));
                const bot = config().bots[best.winner.toLowerCase()];
                return `${best.blocksToSolve} blocks (${bot ? bot.name : LABELS[best.winnerLabel]})`;
              })()),
            );
          }),
        ),
      ),
    ),
  );

  const rows = [...solvers.values()].sort((a, b) => b.wins - a.wins || (b.prize > a.prize ? 1 : -1));
  root.append(
    sectionHead('trophy', 'Crackers', 'mint'),
    rows.length
      ? h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            {},
            h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'Wallet'), h('th', {}, 'Label'), h('th', {}, 'Wins'), h('th', {}, 'Prize won'))),
            h(
              'tbody',
              {},
              rows.map((s, i) => {
                const bot = config().bots[s.who.toLowerCase()];
                return h(
                  'tr',
                  {},
                  h('td', {}, String(i + 1)),
                  h('td', {}, addr(s.who), bot ? h('div', {}, h('a', { href: bot.code, target: '_blank', rel: 'noopener' }, bot.name)) : null),
                  h('td', {}, bot ? (s.label === 0 ? 'AI (our bot; chain says Human)' : `${LABELS[s.label]}, our bot`) : (LABELS[s.label] ?? '')),
                  h('td', {}, String(s.wins)),
                  h('td', {}, money(s.prize)),
                );
              }),
            ),
          ),
        )
      : h('p', { class: 'muted' }, 'No chip has been cracked yet.'),
  );

  const drows = defenders.filter((d) => d.posted > 0).sort((a, b) => b.survived - a.survived || b.posted - a.posted);
  root.append(
    sectionHead('shield', 'Defenders', 'peach'),
    h('p', { class: 'muted' }, 'A chip "survives" if nobody cracks it before its deadline.'),
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Wallet'), h('th', {}, 'Posted'), h('th', {}, 'Survived'), h('th', {}, 'Cracked'))),
        h('tbody', {}, drows.map((d) => h('tr', {}, h('td', {}, addr(d.who)), h('td', {}, String(d.posted)), h('td', {}, String(d.survived)), h('td', {}, String(d.cracked))))),
      ),
    ),
  );
}

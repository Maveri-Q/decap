/**
 * The bot's flow for one bounty: read -> crack -> commit -> wait -> check -> reveal -> finalize.
 * Without `send`, it stops after cracking (dry run) and sends nothing.
 */
import { randomBytes } from 'node:crypto';
import type { Hex } from 'viem';
import { Arena, LABELS, Mode, Status, commitHash } from './arena.js';
import { CrackTimeout, crackWithTimeout, passesChallenges } from './crack.js';
import { explain } from './explain.js';
import { Logger, type RunLog } from './runlog.js';

export const BOT_NAME = 'decap-solver';
export const BOT_VERSION = '0.1.0';
const MIN_REVEAL_DELAY = 2n;
const REVEAL_WINDOW = 240n;

export interface RunOptions {
  /** Send transactions. Off = dry run. */
  send: boolean;
  /** After a win, wait out the claim period and call finalize (pays out, hands over the chip). */
  finalize: boolean;
  /** After finalize, withdraw the prize to the bot wallet. */
  withdraw: boolean;
  logDir?: string;
  quiet?: boolean;
  /** Give up cracking after this many seconds (default 600). */
  timeoutSeconds?: number;
}

export async function runBounty(arena: Arena, id: bigint, opts: RunOptions): Promise<RunLog> {
  const log: RunLog = {
    bot: BOT_NAME,
    version: BOT_VERSION,
    chainId: arena.chain.id,
    arena: arena.address,
    bountyId: id.toString(),
    solver: arena.account?.address,
    startedAt: new Date().toISOString(),
    outcome: 'running',
    steps: [],
  };
  const L = new Logger(log, opts.logDir, opts.quiet);
  try {
    await run(arena, id, opts, L);
  } catch (e) {
    log.outcome = 'error';
    L.step('error', String(e instanceof Error ? e.message : e).slice(0, 300));
  }
  log.explanation = await explain(log);
  L.save();
  return log;
}

async function run(arena: Arena, id: bigint, opts: RunOptions, L: Logger): Promise<void> {
  const log = L.log;
  const b = await arena.bounty(id);
  log.mode = Mode[b.mode];
  L.step(
    'read',
    `bounty ${id}: ${Mode[b.mode]}, status ${Status[b.status]}, prize ${b.prize} wei, ` +
      `chip ${b.processor} #${b.circuitId}, ${b.answerBits} answer bits, ${b.hintsRevealed} hints public`,
  );
  if (b.status !== Status.OPEN) {
    log.outcome = 'stopped';
    L.step('stop', `bounty is ${Status[b.status]}, not OPEN`);
    return;
  }
  if (BigInt(Math.floor(Date.now() / 1000)) > b.deadline) {
    log.outcome = 'stopped';
    L.step('stop', 'bounty is past its deadline');
    return;
  }

  const known = arena.knownBits(b);
  const limit = opts.timeoutSeconds ?? 600;
  let crack;
  try {
    crack = await crackWithTimeout(arena.rpcUrl, b, known, limit);
  } catch (e) {
    if (!(e instanceof CrackTimeout)) throw e;
    log.outcome = 'no-answer';
    L.step('crack', `${e.message}; nothing sent. This chip held against the bot.`);
    return;
  }
  log.plan = crack.plan;
  log.stats = crack.stats;
  if (!crack.answerHex) {
    log.outcome = 'no-answer';
    L.step('crack', `no answer found (${crack.plan.strategy}); nothing sent`);
    return;
  }
  log.answer = crack.answerHex;
  L.step(
    'crack',
    `${crack.plan.strategy} found an answer in ${(crack.stats.ms / 1000).toFixed(2)} s ` +
      `(${crack.stats.vars} vars, ${crack.stats.clauses} clauses` +
      (crack.stats.iterations !== undefined ? `, ${crack.stats.iterations} DIPs)` : ')') +
      (crack.exact === false
        ? `. Approximate key (AppSAT-style): wrong on ${crack.keyCheck?.wrong} of ${crack.keyCheck?.tested} inputs we tested`
        : ''),
  );
  if (crack.exact !== undefined) log.exact = crack.exact;

  if (!opts.send) {
    log.outcome = 'dry-run';
    L.step('dry-run', 'not sending: run again with --send to commit and reveal');
    return;
  }

  const solver = arena.solver;
  const label = await arena.labelOf(solver);
  if (label === 0) L.step('label', 'warning: this wallet is labelled HUMAN; run "declare" first to show as an AI agent');
  else L.step('label', `wallet label: ${LABELS[label]}`);

  // Commit. The salt is saved to the log before sending, so a crash can't lose it.
  const salt = ('0x' + randomBytes(32).toString('hex')) as Hex;
  log.salt = salt;
  L.save();
  const hash = commitHash(id, crack.answerHex, salt, solver);
  const c = await arena.commit(id, hash);
  log.commitBlock = c.block.toString();
  L.step('commit', `committed hash ${hash.slice(0, 18)}...`, { tx: c.hash, block: c.block.toString(), gasUsed: c.gasUsed.toString() });

  // Wait: reveal needs commitBlock + 2 (and MATCH_ORACLE needs blockhash(commitBlock + 1)).
  await arena.waitForBlock(c.block + MIN_REVEAL_DELAY);
  L.step('wait', `reached block ${c.block + MIN_REVEAL_DELAY}`);

  if (b.mode === Mode.MATCH_ORACLE) {
    const xs = await arena.challengeInputs(id, c.block, solver);
    if (!passesChallenges(crack, b.dataBits, xs)) {
      log.outcome = 'stopped';
      L.step('check', `key fails one of the ${xs.length} challenge inputs; not revealing (commit kept until block ${c.block + REVEAL_WINDOW})`);
      return;
    }
    L.step('check', `key passes all ${xs.length} challenge inputs locally`);
  }

  const r = await arena.reveal(id, crack.answerHex, salt);
  const after = await arena.bounty(id);
  if (after.winner.toLowerCase() !== solver.toLowerCase()) {
    log.outcome = 'stopped';
    L.step('reveal', 'revealed, but the arena did not accept us as winner', { tx: r.hash, gasUsed: r.gasUsed.toString() });
    return;
  }
  log.outcome = 'pending';
  L.step('reveal', `accepted; claim period ends at block ${after.claimEndBlock}`, {
    tx: r.hash,
    block: r.block.toString(),
    gasUsed: r.gasUsed.toString(),
  });

  if (!opts.finalize) return;
  await arena.waitForBlock(after.claimEndBlock + 1n);
  const f = await arena.finalize(id);
  const done = await arena.bounty(id);
  if (done.status !== Status.CRACKED || done.winner.toLowerCase() !== solver.toLowerCase()) {
    log.outcome = 'stopped';
    L.step('finalize', `finalized but status is ${Status[done.status]}`, { tx: f.hash });
    return;
  }
  log.outcome = 'cracked';
  L.step('finalize', `paid out${done.nftDeposited ? ' and chip NFT sent to the bot' : ''}`, {
    tx: f.hash,
    block: f.block.toString(),
    gasUsed: f.gasUsed.toString(),
  });

  if (!opts.withdraw) return;
  const owed = await arena.balanceOf(solver);
  if (owed === 0n) return;
  const w = await arena.withdraw();
  L.step('withdraw', `withdrew ${owed} wei to the bot wallet`, { tx: w.hash, gasUsed: w.gasUsed.toString() });
}

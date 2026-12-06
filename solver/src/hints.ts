/**
 * Hint release bot. Gives away one answer bit of a bounty on schedule: bit i is due at
 * start + (i + 1) * hintInterval. The arena accepts a hint from ANY wallet, because it checks the
 * bit and salt against the defender's commitment. So this bot needs only a little OKB for gas,
 * never the defender's key.
 *
 * The arena gives a 1-hour grace period. A hint later than that is marked late, and hints stop
 * for good (the record says so). So this bot must keep running until all hints are out or the
 * bounty closes.
 */
import { readFileSync } from 'node:fs';
import { encodeAbiParameters, keccak256, type Hex } from 'viem';
import { ARENA_ABI, Arena, Status } from './arena.js';

export interface HintSecrets {
  solutionBits: number[];
  hintSalts: Hex[];
}

export function loadHintSecrets(path: string): HintSecrets {
  const s = JSON.parse(readFileSync(path, 'utf8')) as HintSecrets;
  if (!s.hintSalts?.length || s.hintSalts.length !== s.solutionBits.length) throw new Error(`${path} has no hint salts`);
  return s;
}

export function hintCommit(processor: string, circuitId: bigint, i: number, bit: number, salt: Hex): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'address' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'bytes32' }],
      [processor as Hex, circuitId, BigInt(i), BigInt(bit), salt],
    ),
  );
}

export interface HintOptions {
  send: boolean;
  /** Stop after this many hints (default: all). */
  max?: number;
  log?: (s: string) => void;
  /** For tests: a clock other than the chain's latest block time. */
  now?: () => Promise<bigint>;
  /**
   * Run-once mode (for a timer, e.g. GitHub Actions): if the next hint is due later than this many
   * seconds from now, stop instead of waiting. The timer starts the bot again later.
   */
  maxWaitSeconds?: number;
}

/** Releases every hint that is due, waiting between them. Returns how many it released. */
export async function runHints(arena: Arena, id: bigint, secrets: HintSecrets, opts: HintOptions): Promise<number> {
  const log = opts.log ?? ((s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`));
  const now = opts.now ?? (async () => (await arena.pub.getBlock({ blockTag: 'latest' })).timestamp);
  const commits = (await arena.pub.readContract({ address: arena.address, abi: ARENA_ABI, functionName: 'hintCommitsOf', args: [id] })) as Hex[];
  let released = 0;
  for (;;) {
    const b = await arena.bounty(id);
    if (b.status !== Status.OPEN) {
      log(`bounty ${id} is ${Status[b.status]}: no more hints needed`);
      return released;
    }
    const i = b.hintsRevealed;
    if (i >= b.hintCount) {
      log(`all ${b.hintCount} hints are out`);
      return released;
    }
    if (b.hintsLate) {
      log('a hint was late, so hints have stopped for good');
      return released;
    }
    if (opts.max !== undefined && released >= opts.max) return released;
    const bit = secrets.solutionBits[i]!;
    const salt = secrets.hintSalts[i]!;
    // Never send a hint that wouldn't match: that would only waste gas.
    if (hintCommit(b.processor, b.circuitId, i, bit, salt) !== commits[i]) throw new Error(`hint ${i}: secrets file does not match this bounty's commitments`);
    const due = b.start + BigInt(i + 1) * BigInt(b.hintInterval);
    const t = await now();
    if (t < due) {
      const wait = Number(due - t);
      log(`hint ${i} due in ${Math.ceil(wait / 60)} min`);
      if (opts.maxWaitSeconds !== undefined && wait > opts.maxWaitSeconds) return released;
      await new Promise((r) => setTimeout(r, Math.min(wait, 60) * 1000));
      continue;
    }
    if (!opts.send) {
      log(`hint ${i} is due (bit ${bit}). Dry run: not sending. Add --send.`);
      return released;
    }
    const r = await arena.revealHint(id, bit, salt);
    released++;
    log(`hint ${i} released (bit ${bit}), tx ${r.hash}, ${b.hintCount - i - 1} left`);
  }
}

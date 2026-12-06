/**
 * Picks the attack for a bounty and runs it. The choice is a fixed rule (by verification mode),
 * not an LLM decision: OUTPUT_ONE -> one SAT call; MATCH_ORACLE -> the SAT attack.
 */
import {
  Rpc,
  bitsToInt,
  compile,
  flatten,
  intToBits,
  loadWithRefs,
  packBits,
  bytesToHex,
  type Netlist,
} from '../../chips/src/index.js';
import './sat.js'; // registers the Node MiniSat loader
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Hex } from 'viem';
import { crackOutputOne, keyErrors, satAttack, type AttackStats } from './attacks.js';
import { Mode, type Bounty } from './arena.js';

export interface CrackPlan {
  strategy: 'sat-output-one' | 'sat-attack';
  gates: number;
  inputs: number;
  answerBits: number;
  knownBits: number;
}

export interface Crack {
  plan: CrackPlan;
  answerBits: number[] | null;
  answerHex: Hex | null;
  stats: AttackStats;
  /** Inputs used by the SAT attack, packed as integers (for the log). */
  dips?: string[];
  /** SAT attack: true if the key is proven correct on all inputs; false if approximate. */
  exact?: boolean;
  /** Our own error estimate for the key: wrong inputs out of tested ones. */
  keyCheck?: { wrong: number; tested: number };
  /** The locked netlist and oracle, kept for the pre-reveal check. */
  locked?: Netlist;
  oracle?: Netlist;
}

export async function loadFlat(rpcUrl: string, processor: string, id: bigint): Promise<Netlist> {
  const { netlist, refs } = await loadWithRefs(new Rpc([rpcUrl]), processor.toLowerCase(), id);
  if (netlist.elements.some((e) => e.op === 'LATCH')) throw new Error('chips with latches are not supported');
  return flatten(netlist, refs);
}

export async function crackBounty(rpcUrl: string, b: Bounty, known: Map<number, number>): Promise<Crack> {
  const chip = await loadFlat(rpcUrl, b.processor, b.circuitId);
  if (b.mode === Mode.OUTPUT_ONE) {
    if (chip.nIn !== b.answerBits) throw new Error('answer size does not match chip inputs');
    const plan: CrackPlan = {
      strategy: 'sat-output-one',
      gates: chip.elements.length,
      inputs: chip.nIn,
      answerBits: b.answerBits,
      knownBits: known.size,
    };
    const r = crackOutputOne(chip, known);
    return { plan, answerBits: r.answer, answerHex: r.answer && toHex(r.answer), stats: r.stats };
  }
  const oracle = await loadFlat(rpcUrl, b.oracleProcessor, b.oracleId);
  if (chip.nIn !== b.dataBits + b.answerBits || oracle.nIn !== b.dataBits) throw new Error('pin counts do not match');
  const plan: CrackPlan = {
    strategy: 'sat-attack',
    gates: chip.elements.length,
    inputs: chip.nIn,
    answerBits: b.answerBits,
    knownBits: known.size,
  };
  // The oracle chip is public on chain; we simulate it locally (our simulator matches the real
  // eval, see contracts/test/XLayerFork.t.sol).
  // Exact SAT attack, switching to an AppSAT-style approximate key if it doesn't converge
  // quickly (SARLock / Anti-SAT need ~2^n steps for an exact key).
  const r = satAttack(chip, compile(oracle), b.dataBits, known, {
    maxIterations: 20_000,
    approx: { every: 8, queries: 2000, settle: 2 },
  });
  let answer = r.answer;
  // Defence in depth: estimate the key's error rate on 65,536 random inputs plus every DIP.
  // An exact key must be right everywhere. An approximate key may be wrong on a tiny share:
  // the arena checks up to 64 random challenges, so we require < 1 in 4,096.
  const check = answer ? keyErrors(chip, oracle, answer, b.dataBits, r.dips) : undefined;
  if (check && (r.exact ? check.wrong > 0 : check.wrong * 4096 > check.tested)) answer = null;
  return {
    plan,
    answerBits: answer,
    answerHex: answer && toHex(answer),
    stats: r.stats,
    dips: r.dips.map((d) => '0x' + bitsToInt(d).toString(16)),
    exact: r.exact,
    keyCheck: check && { wrong: check.wrong, tested: check.tested },
    locked: chip,
    oracle,
  };
}

/** Packs answer bits the way the arena expects: ceil(bits/8) bytes, LSB-first, zero padding. */
export function toHex(bits: number[]): Hex {
  return bytesToHex(packBits(bits)) as Hex;
}

/** Before revealing a MATCH_ORACLE key, check it on the exact challenge inputs the arena will use. */
export function passesChallenges(c: Crack, dataBits: number, xs: bigint[]): boolean {
  if (!c.locked || !c.oracle || !c.answerBits) return false;
  const lk = compile(c.locked);
  const or = compile(c.oracle);
  return xs.every((x) => {
    const xb = intToBits(x, dataBits);
    const want = or(xb);
    const got = lk([...xb, ...c.answerBits!]);
    return want.every((v, i) => v === got[i]);
  });
}

/** Thrown when the solver ran out of time. */
export class CrackTimeout extends Error {}

/**
 * Runs crackBounty in a child process and kills it after `seconds`.
 * Hard chips (e.g. the SPECK tier) can keep a SAT solver busy for hours; the bot must not hang.
 */
export function crackWithTimeout(rpcUrl: string, b: Bounty, known: Map<number, number>, seconds: number): Promise<Crack> {
  const worker = fileURLToPath(new URL('./crackWorker.ts', import.meta.url));
  return new Promise((resolvePromise, reject) => {
    const child = fork(worker, [], { execArgv: ['--import', 'tsx'], serialization: 'advanced', stdio: 'inherit' });
    const timer = setTimeout(() => {
      child.kill();
      reject(new CrackTimeout(`no answer within ${seconds} s (time limit)`));
    }, seconds * 1000);
    child.once('message', (m: { ok: boolean; crack?: Crack; error?: string }) => {
      clearTimeout(timer);
      if (m.ok) resolvePromise(m.crack!);
      else reject(new Error(m.error));
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`solver process exited (${code})`));
    });
    child.send({ rpcUrl, bounty: b, known });
  });
}

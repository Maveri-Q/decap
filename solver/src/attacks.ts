/**
 * The two attacks the reference bot runs. Both are deterministic: the SAT solver
 * does the cracking. Every answer is re-checked with our simulator before use.
 */
import { compile, evalSliced, type Netlist } from '../../chips/src/netlist.js';
import { Sat, encode, lit } from './satCore.js';

/** Bits the defender has already revealed: index -> value. */
export type Known = ReadonlyMap<number, number>;

export interface AttackStats {
  vars: number;
  clauses: number;
  ms: number;
  /** SAT attack only: distinguishing inputs used. */
  iterations?: number;
}

export interface AttackResult {
  /** The answer bits, or null if the chip has no answer (UNSAT). */
  answer: number[] | null;
  stats: AttackStats;
}

/**
 * Crackme / OUTPUT_ONE: find inputs x with chip(x) == 1. One SAT call.
 * The answer is all nIn input bits.
 */
export function crackOutputOne(flat: Netlist, known: Known = new Map()): AttackResult {
  if (flat.nOut !== 1) throw new Error('OUTPUT_ONE chips have exactly one output');
  const t0 = performance.now();
  const sat = new Sat();
  const { inputs, outputs } = encode(sat, flat);
  sat.add([outputs[0]!]);
  for (const [i, bit] of known) sat.add([lit(inputs[i]!, bit)]);
  const model = sat.solve();
  const answer = model ? inputs.map((v) => Sat.value(model, v)) : null;
  if (answer && compile(flat)(answer)[0] !== 1) throw new Error('internal: SAT answer fails simulation');
  return { answer, stats: { vars: sat.vars, clauses: sat.clauses, ms: performance.now() - t0 } };
}

/** Oracle access: data bits in, output bits out. */
export type Oracle = (x: number[]) => number[];

/**
 * Locked chip / MATCH_ORACLE: the SAT attack (Subramanyan, Ray, Malik, HOST 2015).
 * Locked inputs are data bits then key bits (TAP-02 LSB-first order, as the arena packs them).
 *
 * Loop: find a distinguishing input (DIP) on which two keys still allowed disagree,
 * ask the oracle, and require both keys to match it there. When no DIP is left,
 * every remaining key is functionally equivalent to the right one on all inputs.
 */
export interface SatAttackOptions {
  /** Stop with an error after this many DIPs (exact mode). */
  maxIterations?: number;
  /**
   * AppSAT-style approximate mode (Shamsi et al., HOST 2017, simplified): every `every` DIPs,
   * take any key that fits the constraints so far and test it on `queries` random inputs.
   * Inputs where it's wrong become extra constraints. Stop when it's right on all of them
   * `settle` times in a row. The key is then right on almost all inputs, not proven exact.
   */
  approx?: { every: number; queries: number; settle: number; seed?: number; maxAddPerRound?: number };
  /** MiniSat memory in MB (default 512, or SAT_MEMORY_MB). */
  heapMB?: number;
}

export function satAttack(
  locked: Netlist,
  oracle: Oracle,
  dataBits: number,
  known: Known = new Map(),
  opts: SatAttackOptions | number = {},
): AttackResult & { dips: number[][]; exact: boolean; randomChecks: number } {
  const o: SatAttackOptions = typeof opts === 'number' ? { maxIterations: opts } : opts;
  const maxIterations = o.maxIterations ?? 10_000;
  const keyBits = locked.nIn - dataBits;
  if (keyBits <= 0) throw new Error('locked chip needs key inputs after the data inputs');
  const t0 = performance.now();
  const envHeap = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.SAT_MEMORY_MB;
  const sat = new Sat(o.heapMB ?? Number(envHeap || 512));
  const x = Array.from({ length: dataBits }, () => sat.newVar());
  const k1 = Array.from({ length: keyBits }, () => sat.newVar());
  const k2 = Array.from({ length: keyBits }, () => sat.newVar());
  for (const [i, bit] of known) {
    sat.add([lit(k1[i]!, bit)]);
    sat.add([lit(k2[i]!, bit)]);
  }
  const y1 = encode(sat, locked, [...x, ...k1]).outputs;
  const y2 = encode(sat, locked, [...x, ...k2]).outputs;
  // Miter, switched on by `m`: some output differs.
  const m = sat.newVar();
  const diffs = y1.map((a, i) => sat.xor(a, y2[i]!));
  sat.add([-m, ...diffs]);

  const dips: number[][] = [];
  const constrain = (input: number[], y: number[]) => {
    // Both keys must reproduce the oracle on this input.
    const fixedX = input.map((bit) => (bit ? sat.TRUE : -sat.TRUE));
    for (const k of [k1, k2]) {
      const out = encode(sat, locked, [...fixedX, ...k]).outputs;
      out.forEach((ol, i) => sat.add([lit(ol, y[i]!)]));
    }
  };
  const run = compile(locked);
  let rnd = o.approx?.seed ?? 0x9e3779b9;
  const randBit = () => {
    rnd ^= rnd << 13;
    rnd ^= rnd >>> 17;
    rnd ^= rnd << 5;
    return rnd & 1;
  };
  let calm = 0;
  let randomChecks = 0;
  const done = (answer: number[] | null, exact: boolean) => ({
    answer,
    dips,
    exact,
    randomChecks,
    stats: { vars: sat.vars, clauses: sat.clauses, ms: performance.now() - t0, iterations: dips.length },
  });
  for (;;) {
    if (dips.length >= maxIterations) throw new Error(`SAT attack: no exact key after ${maxIterations} DIPs`);
    const model = sat.solve(m);
    if (!model) break;
    const dip = x.map((v) => Sat.value(model, v));
    dips.push(dip);
    constrain(dip, oracle(dip));

    const a = o.approx;
    if (a && dips.length % a.every === 0) {
      const cand = sat.solve();
      if (!cand) return done(null, true);
      const key = k1.map((v) => Sat.value(cand, v));
      let wrong = 0;
      for (let q = 0; q < a.queries; q++) {
        const xin = Array.from({ length: dataBits }, randBit);
        const want = oracle(xin);
        const got = run([...xin, ...key]);
        randomChecks++;
        if (want.some((v, i) => v !== got[i])) {
          // Like AppSAT, learn from a few wrong inputs per round, not all of them.
          if (wrong < (a.maxAddPerRound ?? 4)) constrain(xin, want);
          wrong++;
        }
      }
      calm = wrong === 0 ? calm + 1 : 0;
      if (calm >= a.settle) return done(key, false);
    }
  }
  const final = sat.solve();
  return done(final ? k1.map((v) => Sat.value(final, v)) : null, true);
}

/**
 * Checks a key against the oracle on `cases` random inputs plus every given input (bit-sliced).
 * Exhaustive when 2^dataBits <= cases.
 */
export function keyMatchesOracle(
  locked: Netlist,
  oracleNl: Netlist,
  key: number[],
  dataBits: number,
  extra: number[][] = [],
  cases = 1 << 16,
): boolean {
  return keyErrors(locked, oracleNl, key, dataBits, extra, cases).wrong === 0;
}

/** Counts inputs where the key gives a wrong output: `cases` random (or all) inputs plus `extra`. */
export function keyErrors(
  locked: Netlist,
  oracleNl: Netlist,
  key: number[],
  dataBits: number,
  extra: number[][] = [],
  cases = 1 << 16,
): { wrong: number; tested: number; exhaustive: boolean } {
  const exhaustive = dataBits <= 30 && 2 ** dataBits <= cases;
  const total = exhaustive ? 2 ** dataBits : cases;
  const keyWords = key.map((k) => (k ? -1 : 0));
  let wrong = 0;
  let tested = 0;
  const check = (dataWords: number[], mask: number) => {
    const want = evalSliced(oracleNl, dataWords);
    const got = evalSliced(locked, [...dataWords, ...keyWords]);
    let diff = 0;
    for (let o = 0; o < want.length; o++) diff |= want[o]! ^ got[o]!;
    diff &= mask;
    for (let j = 0; j < 32; j++) wrong += (diff >>> j) & 1;
    tested += mask === -1 ? 32 : 32 - Math.clz32(mask);
  };
  for (let base = 0; base < total; base += 32) {
    const words = Array.from({ length: dataBits }, (_, i) => {
      let w = 0;
      for (let j = 0; j < 32; j++) {
        const c = base + j;
        const bit = exhaustive ? (i < 31 ? (c >>> i) & 1 : 0) : Math.random() < 0.5 ? 1 : 0;
        w |= bit << j;
      }
      return w;
    });
    const n = Math.min(32, total - base);
    check(words, n === 32 ? -1 : (1 << n) - 1);
  }
  for (const x of extra) check(x.map((b) => (b ? -1 : 0)), 1);
  return { wrong, tested, exhaustive };
}

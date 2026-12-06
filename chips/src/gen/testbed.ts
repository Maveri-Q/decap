/**
 * Testbed seed set: published logic-locking schemes on the same base function (8-bit ALU),
 * so their results can be compared side by side. See docs/TESTBED.md for sources and the
 * exact differences from each paper.
 *
 * - RLL: generateLocked() in locked.ts (random XOR/XNOR key gates with inverters).
 * - SARLock + RLL: as described by Yasin et al. (HOST 2016), via Shen & Zhou, "Double DIP"
 *   (GLSVLSI 2017) §2.2: flip = (inputs == scramble(K1, K2)) AND NOT(scramble == scramble*).
 * - Anti-SAT (type-0) + RLL: Xie & Srivastava, "Anti-SAT: Mitigating SAT Attack on Logic
 *   Locking" (IEEE TCAD; CHES 2016) §III: Y = g(X ^ Kl1) AND NOT g(X ^ Kl2), g = AND (p = 1),
 *   X = n primary inputs, Y XORed into a wire picked at random from the top 30% by observability.
 */
import { Builder, type Sig } from '../builder.js';
import { describe, seedCommitment, type Chip } from '../chip.js';
import { flatten, type Netlist } from '../netlist.js';
import { Rng } from '../rng.js';
import { ALU8_DATA_BITS, alu8Model, generateLocked } from './locked.js';

/** Replays a flat netlist into a builder. `inject(i, s)` may replace gate i's output signal. */
function replay(b: Builder, flat: Netlist, inputs: Sig[], inject?: (i: number, s: Sig) => Sig): Sig[] {
  const map: Sig[] = [0, 1, ...inputs];
  flat.elements.forEach((e, i) => {
    if (e.op !== 'NAND') throw new Error('combinational only');
    const s = b.nand(map[e.a]!, map[e.b]!);
    map.push(inject ? inject(i, s) : s);
  });
  return map.slice(map.length - flat.nOut);
}

/** Key gate as in the papers' footnote: XOR or XNOR, optionally followed by an inverter. Returns x ^ k ^ c. */
function keyGate(b: Builder, x: Sig, k: Sig, rng: Rng): { s: Sig; c: number } {
  const useXnor = rng.bit();
  const inv = rng.bit();
  let s = useXnor ? b.xnor(x, k) : b.xor(x, k);
  if (inv) s = b.not(s);
  return { s, c: useXnor ^ inv };
}

const modelFor = (key: number[], nData: number) => (inputs: number[]) => {
  const k = inputs.slice(nData);
  if (!k.every((bit, i) => (bit ? 1 : 0) === key[i])) throw new Error('model defined for the planted key only');
  return alu8Model(inputs.slice(0, nData));
};

export interface SarlockParams {
  /** Key bits of the traditional (RLL) part, K1. */
  rllBits?: number;
  /** SARLock key bits, K2 = number of compared primary inputs (<= 18). */
  sarBits?: number;
}

/** SARLock on top of RLL. Key layout: [K1 (rllBits) | K2 (sarBits)]. */
export function generateSarlock(seed: string, params: SarlockParams = {}): Chip & { flippedOutput: number } {
  const k1 = params.rllBits ?? 16;
  const m = params.sarBits ?? 16;
  if (m < 1 || m > ALU8_DATA_BITS) throw new Error('sarBits must be 1..18');
  const rll = generateLocked(`${seed}/rll`, { keyBits: k1 });
  const rng = new Rng(`decap/sarlock/v1/${seed}`);
  const b = new Builder(ALU8_DATA_BITS + k1 + m);
  b.noHash = true;
  const data = b.inputs(0, ALU8_DATA_BITS);
  const K1 = b.inputs(ALU8_DATA_BITS, k1);
  const K2 = b.inputs(ALU8_DATA_BITS + k1, m);
  const outs = replay(b, flatten(rll.netlist), [...data, ...K1]);

  // Scramble K1 and K2 by XOR (the paper's example), compare with the inputs, mask the correct value.
  const K1star = rll.solution;
  const K2star = rng.bits(m);
  const S = K2.map((k, i) => b.xor(k, K1[i % k1]!));
  const Sstar = K2star.map((k, i) => k ^ K1star[i % k1]!);
  const hit = b.eq(data.slice(0, m), S, rng);
  const isCorrect = b.eqConst(S, Sstar, rng);
  const flip = b.and(hit, b.not(isCorrect));
  const t = rng.int(outs.length);
  outs[t] = b.xor(outs[t]!, flip);

  const netlist = b.build(outs, rng);
  const key = [...K1star, ...K2star];
  return {
    netlist,
    model: modelFor(key, ALU8_DATA_BITS),
    solution: key,
    flippedOutput: t,
    metadata: describe(netlist, {
      family: 'locked',
      params: { base: 'alu8', scheme: 'SARLock + RLL', rllBits: k1, sarBits: m },
      seedCommitment: seedCommitment(seed),
      verification: 'MATCH_ORACLE',
      answerBits: k1 + m,
      dataBits: ALU8_DATA_BITS,
    }),
  };
}

export interface AntiSatParams {
  /** Key bits of the traditional (RLL) part. */
  rllBits?: number;
  /** Anti-SAT block width n (inputs X = first n primary inputs). Key adds 2n bits. */
  n?: number;
}

/**
 * Observability of each gate of a flat netlist: the share of random inputs (with `fixed`
 * applied to the trailing inputs) where flipping that gate's output changes some output.
 */
export function observability(flat: Netlist, fixed: number[], rng: Rng, words = 64): number[] {
  const nFree = flat.nIn - fixed.length;
  const base = 2 + flat.nIn;
  const S = base + flat.elements.length;
  const ins = Array.from({ length: words }, () =>
    Array.from({ length: flat.nIn }, (_, i) => (i < nFree ? (rng.int(2 ** 30) | (rng.bit() << 30) | (rng.bit() << 31)) : fixed[i - nFree] ? -1 : 0)),
  );
  const run = (w: number[], flipAt: number) => {
    const s = new Int32Array(S);
    s[1] = -1;
    for (let i = 0; i < flat.nIn; i++) s[2 + i] = w[i]!;
    flat.elements.forEach((e, i) => {
      if (e.op !== 'NAND') throw new Error('combinational only');
      let v = ~(s[e.a]! & s[e.b]!);
      if (i === flipAt) v = ~v;
      s[base + i] = v;
    });
    return s.slice(S - flat.nOut);
  };
  const golden = ins.map((w) => run(w, -1));
  return flat.elements.map((_, g) => {
    let seen = 0;
    ins.forEach((w, j) => {
      const o = run(w, g);
      let diff = 0;
      for (let k = 0; k < o.length; k++) diff |= o[k]! ^ golden[j]![k]!;
      seen += popcount(diff);
    });
    return seen / (words * 32);
  });
}

function popcount(x: number): number {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** Type-0 Anti-SAT on top of RLL. Key layout: [K_rll | Kl1 (n) | Kl2 (n)]. */
export function generateAntiSat(
  seed: string,
  params: AntiSatParams = {},
): Chip & { masks: { c1: number[]; c2: number[] }; insertedAtGate: number } {
  const k1 = params.rllBits ?? 16;
  const n = params.n ?? 16;
  if (n < 2 || n > ALU8_DATA_BITS) throw new Error('n must be 2..18');
  const rll = generateLocked(`${seed}/rll`, { keyBits: k1 });
  const rllFlat = flatten(rll.netlist);
  const rng = new Rng(`decap/antisat/v1/${seed}`);

  // Pick Y's wire at random from the top 30% of gates by observability (paper §III-C).
  const obs = observability(rllFlat, rll.solution, rng);
  const lockable = obs.slice(0, obs.length - rllFlat.nOut).map((o, g) => ({ o, g }));
  lockable.sort((a, b) => b.o - a.o || a.g - b.g);
  const top = lockable.slice(0, Math.max(1, Math.ceil(lockable.length * 0.3)));
  const at = top[rng.int(top.length)]!.g;

  const b = new Builder(ALU8_DATA_BITS + k1 + 2 * n);
  b.noHash = true;
  const data = b.inputs(0, ALU8_DATA_BITS);
  const Krll = b.inputs(ALU8_DATA_BITS, k1);
  const Kl1 = b.inputs(ALU8_DATA_BITS + k1, n);
  const Kl2 = b.inputs(ALU8_DATA_BITS + k1 + n, n);
  const X = data.slice(0, n);
  const g1 = X.map((x, i) => keyGate(b, x, Kl1[i]!, rng));
  const g2 = X.map((x, i) => keyGate(b, x, Kl2[i]!, rng));
  const g = b.andAll(g1.map((q) => q.s), rng); // g = AND: on-set size p = 1
  const gbar = b.not(b.andAll(g2.map((q) => q.s), rng));
  const Y = b.and(g, gbar);
  const outs = replay(b, rllFlat, [...data, ...Krll], (i, s) => (i === at ? b.xor(s, Y) : s));

  const netlist = b.build(outs, rng);
  const c1 = g1.map((q) => q.c);
  const c2 = g2.map((q) => q.c);
  // Correct when (Kl1 ^ c1) == (Kl2 ^ c2): pick Kl1 at random and derive Kl2.
  const kl1 = rng.bits(n);
  const kl2 = kl1.map((k, i) => k ^ c1[i]! ^ c2[i]!);
  const key = [...rll.solution, ...kl1, ...kl2];
  return {
    netlist,
    model: modelFor(key, ALU8_DATA_BITS),
    solution: key,
    masks: { c1, c2 },
    insertedAtGate: at,
    metadata: describe(netlist, {
      family: 'locked',
      params: { base: 'alu8', scheme: 'Anti-SAT (type-0) + RLL', rllBits: k1, n },
      seedCommitment: seedCommitment(seed),
      verification: 'MATCH_ORACLE',
      answerBits: k1 + 2 * n,
      dataBits: ALU8_DATA_BITS,
    }),
  };
}

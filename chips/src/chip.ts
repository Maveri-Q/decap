/** Shared chip types and size metrics. */
import { keccak256 } from './keccak.js';
import { analyze, bytesToHex, encode, type Netlist } from './netlist.js';

export type Family = 'crackme' | 'locked' | 'oracle' | 'crunchy';

/**
 * How the arena checks an answer:
 * - OUTPUT_ONE: eval(answer) must return the single bit 1.
 * - MATCH_ORACLE: for challenge inputs x, eval(x ‖ key) must equal oracle.eval(x).
 */
export type Verification = 'OUTPUT_ONE' | 'MATCH_ORACLE';

export interface ChipMetadata {
  family: Family;
  /** Generator parameters (public). */
  params: Record<string, unknown>;
  /** keccak256 of the seed. Published at bounty creation; the seed stays secret until the end. */
  seedCommitment: string;
  verification: Verification;
  nIn: number;
  nOut: number;
  /** Bits of the answer (the secret input or the key). */
  answerBits: number;
  /** For locked chips: how many leading inputs are data (the rest are key bits). */
  dataBits?: number;
  gateCount: number;
  depth: number;
  netlistBytes: number;
  /** Rough gas to `eval` once: 52k + 2.4k per gate (fit to X Layer measurements, TAPEOUT_NOTES §7). */
  evalGasEstimate: number;
  /** Rough gas to tape out: 250k + 2.9k per gate (Cerebr measurements). */
  tapeoutGasEstimate: number;
}

export interface Chip {
  netlist: Netlist;
  /** Independent reference model of what the chip computes (bits in, bits out, LSB first). */
  model: (inputs: number[]) => number[];
  /** The secret answer (bits, LSB first). Never publish before the bounty ends. */
  solution: number[];
  metadata: ChipMetadata;
}

/** Longest path in NAND gates from any input to any output. */
export function depth(n: Netlist): number {
  const base = 2 + n.nIn;
  const d = new Int32Array(base + n.elements.length);
  n.elements.forEach((e, i) => {
    if (e.op === 'NAND') d[base + i] = 1 + Math.max(d[e.a]!, d[e.b]!);
    else if (e.op === 'LATCH') d[base + i] = 0;
    else throw new Error('depth() needs a flat netlist');
  });
  let m = 0;
  for (let k = d.length - n.nOut; k < d.length; k++) m = Math.max(m, d[k]!);
  return m;
}

export const evalGasEstimate = (gates: number) => 52_000 + 2_400 * gates;
export const tapeoutGasEstimate = (gates: number) => 250_000 + 2_900 * gates;

export function seedCommitment(seed: string): string {
  return bytesToHex(keccak256(new TextEncoder().encode(seed)));
}

export function describe(
  n: Netlist,
  fields: Omit<ChipMetadata, 'gateCount' | 'depth' | 'netlistBytes' | 'evalGasEstimate' | 'tapeoutGasEstimate' | 'nIn' | 'nOut'>,
): ChipMetadata {
  const a = analyze(n);
  return {
    ...fields,
    nIn: n.nIn,
    nOut: n.nOut,
    gateCount: a.gateCount,
    depth: depth(n),
    netlistBytes: encode(n.elements).length,
    evalGasEstimate: evalGasEstimate(a.gateCount),
    tapeoutGasEstimate: tapeoutGasEstimate(a.gateCount),
  };
}

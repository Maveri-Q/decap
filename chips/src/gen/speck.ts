/**
 * Crunchy (hard tier): key recovery on round-reduced SPECK32/64.
 *
 * SPECK (Beaulieu et al., NSA, 2013): 16-bit words, 64-bit key, 22 rounds in full,
 * rotations alpha = 7 (right) and beta = 2 (left).
 *
 * The chip takes a 64-bit key and outputs 1 iff the key encrypts two published
 * plaintexts to two published ciphertexts under R rounds. The answer is any such key.
 * Two pairs (64 bits of output) make a wrong key matching by chance very unlikely.
 *
 * Honest limit: R is chosen by measured gate count and eval gas, not by a security proof.
 * Reduced-round SPECK has published attacks; the point is a real, hard search problem.
 */
import { Builder, type Sig } from '../builder.js';
import { describe, seedCommitment, type Chip } from '../chip.js';
import { Rng } from '../rng.js';
import { intToBits } from '../netlist.js';

const MASK = 0xffff;
const ror = (x: number, r: number) => ((x >>> r) | (x << (16 - r))) & MASK;
const rol = (x: number, r: number) => ((x << r) | (x >>> (16 - r))) & MASK;

/** Key as 64-bit integer: k0 | l0 << 16 | l1 << 32 | l2 << 48 (the paper writes it l2 l1 l0 k0). */
export function speckRoundKeys(key: bigint, rounds: number): number[] {
  const w = (i: number) => Number((key >> BigInt(16 * i)) & 0xffffn);
  const k = [w(0)];
  const l = [w(1), w(2), w(3)];
  for (let i = 0; i < rounds - 1; i++) {
    l.push(((k[i]! + ror(l[i]!, 7)) & MASK) ^ i);
    k.push(rol(k[i]!, 2) ^ l[i + 3]!);
  }
  return k;
}

/** Encrypts (x, y) under the first `rounds` round keys. */
export function speckEncrypt(key: bigint, x: number, y: number, rounds: number): [number, number] {
  for (const k of speckRoundKeys(key, rounds)) {
    x = ((ror(x, 7) + y) & MASK) ^ k;
    y = rol(y, 2) ^ x;
  }
  return [x, y];
}

// Word helpers on signal arrays (LSB first): result bit j = input bit (j + r) mod 16 for ror.
const rorW = (w: Sig[], r: number) => w.map((_, j) => w[(j + r) % 16]!);
const rolW = (w: Sig[], r: number) => w.map((_, j) => w[(j - r + 16) % 16]!);

/** Builds the round keys from 64 key signals. */
function roundKeysCircuit(b: Builder, key: Sig[], rounds: number): Sig[][] {
  const k = [key.slice(0, 16)];
  const l = [key.slice(16, 32), key.slice(32, 48), key.slice(48, 64)];
  for (let i = 0; i < rounds - 1; i++) {
    const sum = b.addMod(k[i]!, rorW(l[i]!, 7));
    l.push(b.xorWords(sum, b.constWord(i, 16)));
    k.push(b.xorWords(rolW(k[i]!, 2), l[i + 3]!));
  }
  return k;
}

/** Builds an encryption of constant (x, y) under key signals. Returns [x, y] words. */
export function speckCircuit(b: Builder, roundKeys: Sig[][], x0: number, y0: number): [Sig[], Sig[]] {
  let x = b.constWord(x0, 16);
  let y = b.constWord(y0, 16);
  for (const k of roundKeys) {
    x = b.xorWords(b.addMod(rorW(x, 7), y), k);
    y = b.xorWords(rolW(y, 2), x);
  }
  return [x, y];
}

export interface CrunchyParams {
  rounds?: number;
}

export function generateCrunchy(seed: string, params: CrunchyParams = {}): Chip {
  const rounds = params.rounds ?? 7;
  if (rounds < 1 || rounds > 22) throw new Error('rounds must be 1..22');
  const rng = new Rng(`decap/crunchy/v1/${seed}`);
  const key = (BigInt(rng.u32()) << 32n) | BigInt(rng.u32());
  const pts = [0, 1].map(() => [rng.u32() & MASK, rng.u32() & MASK] as [number, number]);
  const cts = pts.map(([x, y]) => speckEncrypt(key, x, y, rounds));

  const b = new Builder(64);
  const rk = roundKeysCircuit(b, b.inputs(), rounds);
  const checks: Sig[] = [];
  pts.forEach(([x, y], i) => {
    const [cx, cy] = speckCircuit(b, rk, x, y);
    checks.push(b.eqConst([...cx, ...cy], [...intToBits(cts[i]![0], 16), ...intToBits(cts[i]![1], 16)], rng));
  });
  const netlist = b.build([b.andAll(checks)], rng);

  const model = (inputs: number[]) => {
    const k = inputs.slice(0, 64).reduce((v, bit, i) => v | (BigInt(bit ? 1 : 0) << BigInt(i)), 0n);
    const ok = pts.every(([x, y], i) => {
      const [cx, cy] = speckEncrypt(k, x, y, rounds);
      return cx === cts[i]![0] && cy === cts[i]![1];
    });
    return [ok ? 1 : 0];
  };

  return {
    netlist,
    model,
    solution: intToBits(key, 64),
    metadata: describe(netlist, {
      family: 'crunchy',
      params: {
        cipher: 'SPECK32/64',
        rounds,
        pairs: pts.map(([x, y], i) => ({
          plaintext: [x, y],
          ciphertext: cts[i],
        })),
      },
      seedCommitment: seedCommitment(seed),
      verification: 'OUTPUT_ONE',
      answerBits: 64,
    }),
  };
}

export { roundKeysCircuit };

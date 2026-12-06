/**
 * Locked chip (medium tier): random logic locking (RLL, the EPIC-style scheme of
 * Roy, Koushanfar and Markov, 2008), on a small 8-bit ALU.
 *
 * - The oracle chip is the plain ALU. It is taped out too, as the reference.
 * - The locked chip has the same data inputs plus K key inputs. K random internal wires
 *   each get an XOR or XNOR key gate (sometimes followed by an inverter, so the gate type
 *   doesn't give the key bit away). Only the right key bits restore the ALU.
 * - Answer: a key k with locked(x ‖ k) == oracle(x) for all x. Any functionally
 *   equivalent key wins; the arena checks this on random challenge inputs (probabilistic).
 *
 * Honest limit: RLL is known to fall quickly to the SAT attack (Subramanyan, Ray and
 * Malik, HOST 2015). That's expected: it's the medium tier and the testbed's baseline.
 */
import { Builder, type Sig } from '../builder.js';
import { describe, seedCommitment, type Chip } from '../chip.js';
import { Rng } from '../rng.js';
import { evalSliced, flatten, type Netlist } from '../netlist.js';

export const ALU8_DATA_BITS = 18; // a[8], b[8], op[2]

/** Reference model of the ALU: op 0 add, 1 sub, 2 and, 3 xor. 9 outputs: result[8], carry. */
export function alu8Model(inputs: number[]): number[] {
  const word = (from: number, n: number) => inputs.slice(from, from + n).reduce((v, bit, i) => v | ((bit ? 1 : 0) << i), 0);
  const a = word(0, 8);
  const b = word(8, 8);
  const op = word(16, 2);
  let r: number;
  let carry = 0;
  if (op === 0) {
    r = a + b;
    carry = r >> 8;
  } else if (op === 1) {
    r = a + (~b & 0xff) + 1; // two's complement subtraction; carry = no borrow
    carry = r >> 8;
  } else if (op === 2) r = a & b;
  else r = a ^ b;
  return [...Array.from({ length: 8 }, (_, i) => (r >> i) & 1), carry];
}

/** Builds the ALU on the given data signals. */
function buildAlu8(bld: Builder, data: Sig[]): Sig[] {
  const a = data.slice(0, 8);
  const bIn = data.slice(8, 16);
  const [op0, op1] = [data[16]!, data[17]!];
  // add/sub share one adder: b ^ op0, carry-in op0.
  const sum = bld.add(a, bIn.map((s) => bld.xor(s, op0)), op0);
  const logic = a.map((s, i) => bld.mux(op0, bld.and(s, bIn[i]!), bld.xor(s, bIn[i]!)));
  const result = sum.slice(0, 8).map((s, i) => bld.mux(op1, s, logic[i]!));
  const carry = bld.and(sum[8]!, bld.not(op1));
  return [...result, carry];
}

export function generateOracle(seed = 'oracle'): Chip {
  const b = new Builder(ALU8_DATA_BITS);
  const netlist = b.build(buildAlu8(b, b.inputs()));
  return {
    netlist,
    model: alu8Model,
    solution: [],
    metadata: describe(netlist, {
      family: 'oracle',
      params: { base: 'alu8' },
      seedCommitment: seedCommitment(seed),
      verification: 'OUTPUT_ONE', // not a bounty itself: it's the reference for MATCH_ORACLE
      answerBits: 0,
      dataBits: ALU8_DATA_BITS,
    }),
  };
}

export interface LockedParams {
  /** Number of key bits (key gates). */
  keyBits?: number;
}

/**
 * Inserts K key gates into a flat combinational netlist. Returns the locked netlist
 * (inputs: data then key) and the correct key.
 */
export function lockNetlist(base: Netlist, keyBits: number, rng: Rng): { netlist: Netlist; key: number[] } {
  const flat = flatten(base);
  const nData = flat.nIn;
  const gates = flat.elements.length;
  // Don't lock the final output buffers; pick among gates that aren't outputs.
  const candidates = Array.from({ length: gates - flat.nOut }, (_, i) => i);
  if (keyBits > candidates.length) throw new Error('more key bits than lockable gates');
  const chosen = new Map<number, number>(); // gate index -> key index
  rng.shuffle(candidates).slice(0, keyBits).forEach((g, k) => chosen.set(g, k));

  const b = new Builder(nData + keyBits);
  b.noHash = true; // keep structure: hashing could merge key logic in revealing ways
  const key: number[] = new Array(keyBits);
  const map: Sig[] = [0, 1, ...Array.from({ length: nData }, (_, i) => b.input(i))];
  flat.elements.forEach((e, i) => {
    if (e.op !== 'NAND') throw new Error('combinational only');
    let s = b.nand(map[e.a]!, map[e.b]!);
    const k = chosen.get(i);
    if (k !== undefined) {
      const kin = b.input(nData + k);
      const useXnor = rng.bit() === 1;
      const invertAfter = rng.bit() === 1;
      s = useXnor ? b.xnor(s, kin) : b.xor(s, kin);
      if (invertAfter) s = b.not(s);
      // XOR passes s when key=0; XNOR passes s when key=1; an inverter after flips that.
      key[k] = (useXnor ? 1 : 0) ^ (invertAfter ? 1 : 0);
    }
    map.push(s);
  });
  const outs = map.slice(map.length - flat.nOut);
  return { netlist: b.build(outs, rng), key };
}

/** Exhaustively checks locked(x ‖ key) == oracle(x) for all data inputs (needs small nData). */
export function keyRestoresOracle(locked: Netlist, oracle: Netlist, key: number[], nData: number): boolean {
  const lf = flatten(locked);
  const of = flatten(oracle);
  const cases = 1 << nData;
  for (let w = 0; w < Math.max(1, cases / 32); w++) {
    const dataWords = Array.from({ length: nData }, (_, i) => {
      let word = 0;
      for (let j = 0; j < 32; j++) if ((((w * 32 + j) % cases) >> i) & 1) word |= 1 << j;
      return word;
    });
    const want = evalSliced(of, dataWords);
    const got = evalSliced(lf, [...dataWords, ...key.map((k) => (k ? -1 : 0))]);
    for (let o = 0; o < want.length; o++) if (want[o] !== got[o]) return false;
  }
  return true;
}

export function generateLocked(seed: string, params: LockedParams = {}): Chip {
  const keyBits = params.keyBits ?? 16;
  const oracle = generateOracle();
  for (let attempt = 0; attempt < 20; attempt++) {
    const rng = new Rng(`decap/locked/v1/${seed}/${attempt}`);
    const { netlist, key } = lockNetlist(oracle.netlist, keyBits, rng);
    // Every key bit must matter: flipping any one must break the chip on some input.
    const everyBitMatters = key.every((_, k) => {
      const wrong = [...key];
      wrong[k] = 1 - wrong[k]!;
      return !keyRestoresOracle(netlist, oracle.netlist, wrong, ALU8_DATA_BITS);
    });
    if (!everyBitMatters) continue;
    return {
      netlist,
      model: (inputs) => {
        const k = inputs.slice(ALU8_DATA_BITS, ALU8_DATA_BITS + keyBits);
        const right = k.every((bit, i) => (bit ? 1 : 0) === key[i]);
        // The model is exact only for the right key; for wrong keys use the netlist itself.
        if (!right) throw new Error('model defined for the correct key only');
        return alu8Model(inputs.slice(0, ALU8_DATA_BITS));
      },
      solution: key,
      metadata: describe(netlist, {
        family: 'locked',
        params: { base: 'alu8', scheme: 'RLL (EPIC-style)', keyBits, attempt },
        seedCommitment: seedCommitment(seed),
        verification: 'MATCH_ORACLE',
        answerBits: keyBits,
        dataBits: ALU8_DATA_BITS,
      }),
    };
  }
  throw new Error('could not place key gates so that every key bit matters');
}

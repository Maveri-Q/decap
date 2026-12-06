/**
 * Crackme (easy tier): outputs 1 for exactly one secret input.
 *
 * Not a plain comparator. The input first goes through a random invertible linear
 * layer over GF(2) (a chain of random "y_i ^= y_j" steps), and the result is compared
 * with the secret pushed through the same layer. So no gate reads a secret bit directly.
 * Decoy logic (random cones that always cancel out) and a random gate order hide the
 * structure further.
 *
 * Honest limit: this is the training and live-demo tier. A SAT solver, or plain
 * Gaussian elimination on the linear layer, cracks it in seconds by design.
 */
import { Builder, type Sig } from '../builder.js';
import { describe, seedCommitment, type Chip } from '../chip.js';
import { Rng } from '../rng.js';

export interface CrackmeParams {
  /** Secret input width in bits. */
  width?: number;
  /** Mixing steps in the linear layer (default 3 × width). */
  mixSteps?: number;
  /** Number of decoy cones (default width / 4). */
  decoys?: number;
}

/** Applies the mixing steps to concrete bits. */
function mixBits(bits: number[], steps: [number, number][]): number[] {
  const y = [...bits];
  for (const [i, j] of steps) y[i] = y[i]! ^ y[j]!;
  return y;
}

export function generateCrackme(seed: string, params: CrackmeParams = {}): Chip {
  const width = params.width ?? 32;
  const mixSteps = params.mixSteps ?? 3 * width;
  const decoys = params.decoys ?? Math.max(1, Math.floor(width / 4));
  if (width < 2 || width > 256) throw new Error('width must be 2..256');
  const rng = new Rng(`decap/crackme/v1/${seed}`);

  const secret = rng.bits(width);
  const steps: [number, number][] = [];
  for (let k = 0; k < mixSteps; k++) {
    const i = rng.int(width);
    let j = rng.int(width - 1);
    if (j >= i) j++;
    steps.push([i, j]);
  }
  const target = mixBits(secret, steps);

  const b = new Builder(width);
  let y: Sig[] = b.inputs();
  for (const [i, j] of steps) {
    y = [...y];
    y[i] = b.xor(y[i]!, y[j]!);
  }
  let out = b.eqConst(y, target, rng);

  // Decoys: random nonlinear cones d; nand(d, not d) is always 1, so AND-ing it in changes nothing.
  for (let k = 0; k < decoys; k++) {
    let d = b.input(rng.int(width));
    for (let t = 0; t < 3 + rng.int(4); t++) {
      const other = rng.bit() ? b.input(rng.int(width)) : y[rng.int(width)]!;
      d = rng.pick([b.and(d, other), b.or(d, other), b.xor(d, other)]);
    }
    const always1 = b.nand(d, b.not(d));
    out = rng.bit() ? b.and(out, always1) : b.and(always1, out);
  }

  const netlist = b.build([out], rng);
  return {
    netlist,
    model: (inputs) => [secret.every((s, i) => (inputs[i] ? 1 : 0) === s) ? 1 : 0],
    solution: secret,
    metadata: describe(netlist, {
      family: 'crackme',
      params: { width, mixSteps, decoys },
      seedCommitment: seedCommitment(seed),
      verification: 'OUTPUT_ONE',
      answerBits: width,
    }),
  };
}

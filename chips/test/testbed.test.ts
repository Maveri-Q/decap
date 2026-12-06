import { describe, expect, it } from 'vitest';
import {
  ALU8_DATA_BITS,
  evalSliced,
  flatten,
  generateAntiSat,
  generateOracle,
  generateSarlock,
  type Netlist,
} from '../src/index.js';

const oracle = flatten(generateOracle().netlist);
const ALL = 1 << ALU8_DATA_BITS;

/** Over all 2^18 data inputs: how many give a wrong output, and on which output bits. */
function corruption(locked: Netlist, key: number[]): { inputs: number; outputs: Set<number> } {
  const flat = flatten(locked);
  const keyWords = key.map((k) => (k ? -1 : 0));
  let inputs = 0;
  const outputs = new Set<number>();
  for (let base = 0; base < ALL; base += 32) {
    const data = Array.from({ length: ALU8_DATA_BITS }, (_, i) => {
      let w = 0;
      for (let j = 0; j < 32; j++) w |= (((base + j) >>> i) & 1) << j;
      return w;
    });
    const want = evalSliced(oracle, data);
    const got = evalSliced(flat, [...data, ...keyWords]);
    let any = 0;
    for (let o = 0; o < want.length; o++) {
      const d = want[o]! ^ got[o]!;
      if (d) outputs.add(o);
      any |= d;
    }
    for (let j = 0; j < 32; j++) inputs += (any >>> j) & 1;
  }
  return { inputs, outputs };
}

describe('SARLock + RLL', () => {
  const chip = generateSarlock('tb-sar', { rllBits: 16, sarBits: 16 });
  const k1 = 16;

  it('the planted key restores the ALU on every input', () => {
    expect(corruption(chip.netlist, chip.solution).inputs).toBe(0);
    expect(chip.metadata.answerBits).toBe(32);
  });

  it('a wrong SARLock key (right RLL key) breaks exactly one compared-input pattern, on one output', () => {
    // Paper property: each wrong key corrupts the output for one input pattern.
    // 16 of 18 inputs are compared, so one pattern = 2^(18-16) = 4 full inputs.
    for (const flipBit of [0, 7, 15]) {
      const wrong = [...chip.solution];
      wrong[k1 + flipBit] = 1 - wrong[k1 + flipBit]!;
      const c = corruption(chip.netlist, wrong);
      expect(c.inputs).toBe(4);
      expect([...c.outputs]).toEqual([chip.flippedOutput]);
    }
  });

  it('a wrong RLL key breaks many inputs (the traditional part stops guessing)', () => {
    const wrong = [...chip.solution];
    wrong[3] = 1 - wrong[3]!;
    expect(corruption(chip.netlist, wrong).inputs).toBeGreaterThan(1000);
  });
});

describe('Anti-SAT (type-0) + RLL', () => {
  const n = 16;
  const k1 = 16;
  const chip = generateAntiSat('tb-anti', { rllBits: k1, n });

  it('the planted key restores the ALU on every input', () => {
    expect(corruption(chip.netlist, chip.solution).inputs).toBe(0);
    expect(chip.metadata.answerBits).toBe(k1 + 2 * n);
  });

  it('every key with (Kl1 ^ c1) == (Kl2 ^ c2) is correct (2^n correct block keys)', () => {
    const { c1, c2 } = chip.masks;
    for (let t = 0; t < 3; t++) {
      const kl1 = Array.from({ length: n }, () => (Math.random() < 0.5 ? 1 : 0));
      const kl2 = kl1.map((k, i) => k ^ c1[i]! ^ c2[i]!);
      const key = [...chip.solution.slice(0, k1), ...kl1, ...kl2];
      expect(corruption(chip.netlist, key).inputs).toBe(0);
    }
  });

  it('a wrong block key fires Y on one n-bit pattern only (p = 1): at most 2^(18-n) bad inputs', () => {
    for (const i of [0, 9, 15]) {
      const wrong = [...chip.solution];
      wrong[k1 + n + i] = 1 - wrong[k1 + n + i]!;
      const c = corruption(chip.netlist, wrong);
      expect(c.inputs).toBeLessThanOrEqual(2 ** (ALU8_DATA_BITS - n));
    }
  });

  it('Y is placed on a highly observable wire, so a wrong block key is visible', () => {
    // With some wrong block keys the single firing pattern lands on inputs where Y is observed.
    let seen = 0;
    for (let t = 0; t < 8; t++) {
      const wrong = [...chip.solution];
      for (let i = 0; i < n; i++) if (Math.random() < 0.5) wrong[k1 + i] = 1 - wrong[k1 + i]!;
      if (wrong.slice(k1).every((v, i) => v === chip.solution[k1 + i])) continue;
      seen += corruption(chip.netlist, wrong).inputs;
    }
    expect(seen).toBeGreaterThan(0);
  });
});

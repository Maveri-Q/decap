import { describe, expect, it } from 'vitest';
import {
  ALU8_DATA_BITS,
  compile,
  flatten,
  generateCrackme,
  generateCrunchy,
  generateLocked,
  generateOracle,
  generateSarlock,
  generateAntiSat,
  type Netlist,
} from '../../chips/src/index.js';
import { crackOutputOne, keyErrors, keyMatchesOracle, satAttack } from '../src/attacks.js';
import { Sat, encode } from '../src/sat.js';

const flat = (n: Netlist) => flatten(n);

describe('Tseitin encoding', () => {
  it('matches the simulator on random inputs', () => {
    const chip = generateLocked('enc-test', { keyBits: 8 });
    const nl = flat(chip.netlist);
    const run = compile(nl);
    for (let t = 0; t < 40; t++) {
      const x = Array.from({ length: nl.nIn }, () => (Math.random() < 0.5 ? 1 : 0));
      const sat = new Sat();
      const { inputs, outputs } = encode(sat, nl);
      inputs.forEach((v, i) => sat.add([x[i] ? v : -v]));
      const model = sat.solve()!;
      expect(outputs.map((o) => Sat.value(model, o))).toEqual(run(x));
    }
  });

  it('reports UNSAT for a chip that can never output 1', () => {
    // out = NAND(1,1) = 0 always
    const nl: Netlist = { nIn: 1, nOut: 1, elements: [{ op: 'NAND', a: 1, b: 1 }] };
    expect(crackOutputOne(nl).answer).toBeNull();
  });
});

describe('crackme (OUTPUT_ONE)', () => {
  for (const width of [8, 16, 32, 64]) {
    it(`cracks a ${width}-bit crackme and finds the planted secret`, () => {
      const chip = generateCrackme(`bot-crackme-${width}`, { width });
      const r = crackOutputOne(flat(chip.netlist));
      expect(r.answer).not.toBeNull();
      expect(compile(flat(chip.netlist))(r.answer!)).toEqual([1]);
      // The generator's chip has exactly one accepting input, so SAT must find the secret itself.
      expect(r.answer).toEqual(chip.solution);
    });
  }

  it('uses revealed hint bits', () => {
    const chip = generateCrackme('bot-hints', { width: 32 });
    const known = new Map(chip.solution.slice(0, 10).map((b, i) => [i, b] as [number, number]));
    expect(crackOutputOne(flat(chip.netlist), known).answer).toEqual(chip.solution);
  });

  it('returns no answer when hints contradict the chip', () => {
    const chip = generateCrackme('bot-lie', { width: 16 });
    const lie = new Map([[0, 1 - chip.solution[0]!]]);
    expect(crackOutputOne(flat(chip.netlist), lie).answer).toBeNull();
  });
});

describe('locked chip (SAT attack)', () => {
  const oracleChip = generateOracle();
  const oracleNl = flat(oracleChip.netlist);
  const oracle = compile(oracleNl);

  for (const keyBits of [8, 16, 32]) {
    it(`recovers a working ${keyBits}-bit key`, () => {
      const chip = generateLocked(`bot-locked-${keyBits}`, { keyBits });
      const locked = flat(chip.netlist);
      const r = satAttack(locked, oracle, ALU8_DATA_BITS);
      expect(r.answer).not.toBeNull();
      expect(r.answer).toHaveLength(keyBits);
      // Exhaustive over all 2^18 data inputs: the key restores the ALU everywhere.
      expect(keyMatchesOracle(locked, oracleNl, r.answer!, ALU8_DATA_BITS, [], 1 << 18)).toBe(true);
      expect(r.stats.iterations).toBeGreaterThan(0);
    });
  }

  it('needs fewer distinguishing inputs when hints are revealed', () => {
    const chip = generateLocked('bot-locked-hints', { keyBits: 32 });
    const locked = flat(chip.netlist);
    const none = satAttack(locked, oracle, ALU8_DATA_BITS);
    const known = new Map(chip.solution.slice(0, 24).map((b, i) => [i, b] as [number, number]));
    const some = satAttack(locked, oracle, ALU8_DATA_BITS, known);
    expect(some.answer!.slice(0, 24)).toEqual(chip.solution.slice(0, 24));
    expect(keyMatchesOracle(locked, oracleNl, some.answer!, ALU8_DATA_BITS, [], 1 << 18)).toBe(true);
    expect(some.stats.iterations!).toBeLessThanOrEqual(none.stats.iterations!);
  });

  it('a wrong key fails the oracle check', () => {
    const chip = generateLocked('bot-wrong', { keyBits: 16 });
    const wrong = [...chip.solution];
    wrong[3] = 1 - wrong[3]!;
    expect(keyMatchesOracle(flat(chip.netlist), oracleNl, wrong, ALU8_DATA_BITS, [], 1 << 18)).toBe(false);
  });
});

describe('crunchy (SPECK) is out of reach on purpose', () => {
  it('encodes, but we do not expect a quick answer', () => {
    const chip = generateCrunchy('bot-crunchy', { rounds: 2 });
    const nl = flat(chip.netlist);
    const sat = new Sat();
    encode(sat, nl);
    expect(sat.clauses).toBe(3 * nl.elements.length + 1);
  });
});

describe('testbed: SAT-attack resistance and the approximate attack', () => {
  const oracleNl = flat(generateOracle().netlist);
  const oracle = compile(oracleNl);

  // Papers: SARLock has 2^m - 1 wrong SARLock keys and each DIP rules out one, so >= 2^m - 1 DIPs.
  // Anti-SAT (Theorem 1, p = 1): >= 2^n DIPs.
  for (const m of [4, 6]) {
    it(`SARLock with ${m} key bits needs at least 2^${m} - 1 DIPs`, () => {
      const chip = generateSarlock(`dips-sar-${m}`, { rllBits: 8, sarBits: m });
      const r = satAttack(flat(chip.netlist), oracle, ALU8_DATA_BITS);
      expect(r.exact).toBe(true);
      expect(r.stats.iterations!).toBeGreaterThanOrEqual(2 ** m - 1);
      expect(keyMatchesOracle(flat(chip.netlist), oracleNl, r.answer!, ALU8_DATA_BITS, [], 1 << 18)).toBe(true);
    });
  }
  for (const n of [4, 6]) {
    it(`Anti-SAT with n = ${n} needs at least 2^${n} DIPs`, () => {
      const chip = generateAntiSat(`dips-anti-${n}`, { rllBits: 8, n });
      const r = satAttack(flat(chip.netlist), oracle, ALU8_DATA_BITS);
      expect(r.stats.iterations!).toBeGreaterThanOrEqual(2 ** n);
    });
  }

  it('RLL: the approximate mode still ends with an exact key', () => {
    const chip = generateLocked('appsat-rll', { keyBits: 32 });
    const r = satAttack(flat(chip.netlist), oracle, ALU8_DATA_BITS, new Map(), { approx: { every: 8, queries: 2000, settle: 2 } });
    expect(r.exact).toBe(true);
    expect(keyErrors(flat(chip.netlist), oracleNl, r.answer!, ALU8_DATA_BITS, [], 1 << 18).wrong).toBe(0);
  });

  for (const [name, make] of [
    ['SARLock 16 + RLL 16', () => generateSarlock('appsat-sar', {})],
    ['Anti-SAT 16 + RLL 16', () => generateAntiSat('appsat-anti', {})],
  ] as const) {
    it(`${name}: approximate key is wrong on at most 8 of 262,144 inputs, in few DIPs`, () => {
      const nl = flat(make().netlist);
      const r = satAttack(nl, oracle, ALU8_DATA_BITS, new Map(), { maxIterations: 2000, approx: { every: 8, queries: 2000, settle: 2 } });
      expect(r.exact).toBe(false);
      expect(r.stats.iterations!).toBeLessThan(200);
      const e = keyErrors(nl, oracleNl, r.answer!, ALU8_DATA_BITS, [], 1 << 18);
      expect(e.exhaustive).toBe(true);
      expect(e.wrong).toBeLessThanOrEqual(8);
    });
  }
});

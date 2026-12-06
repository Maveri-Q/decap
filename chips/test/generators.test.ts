import { describe, expect, it } from 'vitest';
import { generateCrackme } from '../src/gen/crackme.js';
import { ALU8_DATA_BITS, alu8Model, generateLocked, generateOracle, keyRestoresOracle } from '../src/gen/locked.js';
import { generateCrunchy, roundKeysCircuit, speckCircuit, speckEncrypt } from '../src/gen/speck.js';
import { Builder } from '../src/builder.js';
import { Rng } from '../src/rng.js';
import { analyze, bitsToInt, compile, encode, evalSliced, flatten, intToBits, decode } from '../src/netlist.js';

describe('crackme', () => {
  it('16-bit: outputs 1 for the secret and 0 for every other input (exhaustive, 65,536 inputs)', () => {
    const chip = generateCrackme('test-16', { width: 16 });
    const f = compile(chip.netlist);
    let ones = 0;
    for (let x = 0; x < 1 << 16; x++) {
      const bits = intToBits(x, 16);
      const out = f(bits);
      expect(out).toEqual(chip.model(bits));
      ones += out[0]!;
    }
    expect(ones).toBe(1);
    expect(f(chip.solution)).toEqual([1]);
  });

  it('32-bit: secret gives 1; every single-bit flip and 20,000 random inputs give 0', () => {
    const chip = generateCrackme('test-32', { width: 32 });
    const f = compile(chip.netlist);
    expect(f(chip.solution)).toEqual([1]);
    for (let i = 0; i < 32; i++) {
      const wrong = [...chip.solution];
      wrong[i] = 1 - wrong[i]!;
      expect(f(wrong)).toEqual([0]);
    }
    const r = new Rng('rand');
    for (let k = 0; k < 20_000; k++) {
      const bits = r.bits(32);
      expect(f(bits)).toEqual(chip.model(bits));
    }
  });

  it('is deterministic per seed, different across seeds, and well-formed', () => {
    const a = generateCrackme('same', { width: 24 });
    const b = generateCrackme('same', { width: 24 });
    const c = generateCrackme('other', { width: 24 });
    expect(encode(a.netlist.elements)).toEqual(encode(b.netlist.elements));
    expect(c.solution).not.toEqual(a.solution);
    expect(analyze(a.netlist).nState).toBe(0);
    // The encoded bytes decode back to the same netlist.
    expect(decode(encode(a.netlist.elements))).toEqual(a.netlist.elements);
    expect(a.metadata.seedCommitment).toMatch(/^0x[0-9a-f]{64}$/);
    expect(a.metadata.verification).toBe('OUTPUT_ONE');
  });

  it('no secret bit is wired straight to a comparator: inputs feed the mixing layer', () => {
    // Weak structural check: the netlist isn't just one AND tree over raw inputs.
    const chip = generateCrackme('struct', { width: 32 });
    expect(chip.metadata.gateCount).toBeGreaterThan(32 * 4);
  });
});

describe('locked chip (RLL on an 8-bit ALU)', () => {
  const oracle = generateOracle();
  const chip = generateLocked('test-locked', { keyBits: 16 });

  it('oracle matches the ALU reference model on all 262,144 inputs', () => {
    const flat = flatten(oracle.netlist);
    const mismatches: number[] = [];
    for (let w = 0; w < (1 << ALU8_DATA_BITS) / 32; w++) {
      const words = Array.from({ length: ALU8_DATA_BITS }, (_, i) => {
        let word = 0;
        for (let j = 0; j < 32; j++) if (((w * 32 + j) >> i) & 1) word |= 1 << j;
        return word;
      });
      const out = evalSliced(flat, words);
      for (let j = 0; j < 32; j++) {
        const x = w * 32 + j;
        const want = alu8Model(intToBits(x, ALU8_DATA_BITS));
        for (let o = 0; o < want.length; o++) if (((out[o]! >>> j) & 1) !== want[o]) mismatches.push(x);
      }
    }
    expect(mismatches).toEqual([]);
  }, 60_000);

  it('the correct key restores the oracle on all 262,144 data inputs', () => {
    expect(keyRestoresOracle(chip.netlist, oracle.netlist, chip.solution, ALU8_DATA_BITS)).toBe(true);
  });

  it('every single-bit key error breaks the chip', () => {
    for (let k = 0; k < chip.solution.length; k++) {
      const wrong = [...chip.solution];
      wrong[k] = 1 - wrong[k]!;
      expect(keyRestoresOracle(chip.netlist, oracle.netlist, wrong, ALU8_DATA_BITS)).toBe(false);
    }
  });

  it('random wrong keys are rejected', () => {
    const r = new Rng('wrong-keys');
    for (let t = 0; t < 50; t++) {
      const k = r.bits(16);
      if (k.every((b, i) => b === chip.solution[i])) continue;
      expect(keyRestoresOracle(chip.netlist, oracle.netlist, k, ALU8_DATA_BITS)).toBe(false);
    }
  });

  it('metadata', () => {
    expect(chip.netlist.nIn).toBe(ALU8_DATA_BITS + 16);
    expect(chip.metadata.verification).toBe('MATCH_ORACLE');
    expect(chip.metadata.dataBits).toBe(ALU8_DATA_BITS);
  });
});

describe('crunchy (SPECK32/64)', () => {
  // Official test vector from the SIMON/SPECK paper (Beaulieu et al. 2013), SPECK32/64:
  // key 1918 1110 0908 0100, plaintext 6574 694c, ciphertext a868 42f2.
  const KEY = 0x1918_1110_0908_0100n;

  it('reference model matches the official 22-round test vector', () => {
    expect(speckEncrypt(KEY, 0x6574, 0x694c, 22)).toEqual([0xa868, 0x42f2]);
  });

  it('the NAND circuit matches the official test vector at full 22 rounds', () => {
    const b = new Builder(64);
    const rk = roundKeysCircuit(b, b.inputs(), 22);
    const [x, y] = speckCircuit(b, rk, 0x6574, 0x694c);
    const n = b.build([...x, ...y]);
    const out = compile(n)(intToBits(KEY, 64));
    expect(Number(bitsToInt(out.slice(0, 16)))).toBe(0xa868);
    expect(Number(bitsToInt(out.slice(16, 32)))).toBe(0x42f2);
  });

  it('circuit matches the model for random keys at 7 rounds', () => {
    const b = new Builder(64);
    const rk = roundKeysCircuit(b, b.inputs(), 7);
    const [x, y] = speckCircuit(b, rk, 0x1234, 0xabcd);
    const f = compile(b.build([...x, ...y]));
    const r = new Rng('speck-keys');
    for (let t = 0; t < 300; t++) {
      const key = (BigInt(r.u32()) << 32n) | BigInt(r.u32());
      const out = f(intToBits(key, 64));
      expect([Number(bitsToInt(out.slice(0, 16))), Number(bitsToInt(out.slice(16, 32)))]).toEqual(
        speckEncrypt(key, 0x1234, 0xabcd, 7),
      );
    }
  });

  it('chip outputs 1 for the secret key and 0 for wrong keys', () => {
    const chip = generateCrunchy('test-crunchy', { rounds: 7 });
    const f = compile(chip.netlist);
    expect(f(chip.solution)).toEqual([1]);
    const r = new Rng('wrong');
    for (let t = 0; t < 300; t++) {
      const bits = r.bits(64);
      expect(f(bits)).toEqual(chip.model(bits));
    }
    for (let i = 0; i < 64; i += 7) {
      const wrong = [...chip.solution];
      wrong[i] = 1 - wrong[i]!;
      expect(f(wrong)).toEqual([0]);
    }
  });
});

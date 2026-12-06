import { describe, expect, it } from 'vitest';
import { Builder } from '../src/builder.js';
import { keccak256 } from '../src/keccak.js';
import { Rng } from '../src/rng.js';
import { analyze, bitsToInt, bytesToHex, compile, evalPacked, intToBits, packBits, unpackBits, type Netlist } from '../src/netlist.js';

const enc = (s: string) => new TextEncoder().encode(s);

/** Runs a built netlist on integer inputs (LSB first) and returns the integer output. */
function run(n: Netlist, x: bigint | number): bigint {
  return bitsToInt(unpackBits(evalPacked(n, packBits(intToBits(x, n.nIn))), n.nOut));
}

describe('keccak256', () => {
  it('matches known vectors', () => {
    expect(bytesToHex(keccak256(enc('')))).toBe('0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
    expect(bytesToHex(keccak256(enc('abc')))).toBe('0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
    expect(bytesToHex(keccak256(enc('The quick brown fox jumps over the lazy dog')))).toBe(
      '0x4d741b6f1eb29cb2a9b9911c82f56fa8d73b04959d3d9d222895df6c0b28aa15',
    );
    // Multi-block input (> 136-byte rate), cross-checked with an independent Python implementation.
    expect(bytesToHex(keccak256(new Uint8Array(200)))).toBe(
      '0xe1bb54e1bc3af48d01e5dbfc81015c98152a574f6428c6948aa4837c9c0baad9',
    );
    expect(bytesToHex(keccak256(enc('transfer(address,uint256)'))).slice(0, 10)).toBe('0xa9059cbb');
  });
});

describe('Rng', () => {
  it('is deterministic per seed and different across seeds', () => {
    const a = new Rng('seed-1');
    const b = new Rng('seed-1');
    const c = new Rng('seed-2');
    const xs = Array.from({ length: 8 }, () => a.u32());
    expect(Array.from({ length: 8 }, () => b.u32())).toEqual(xs);
    expect(Array.from({ length: 8 }, () => c.u32())).not.toEqual(xs);
  });
  it('int(n) stays in range', () => {
    const r = new Rng('x');
    for (let i = 0; i < 1000; i++) {
      const v = r.int(7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(7);
    }
  });
});

describe('Builder gadgets (exhaustive)', () => {
  it('basic gates', () => {
    const ops: [string, (b: Builder, x: number, y: number) => number, (x: number, y: number) => number][] = [
      ['and', (b, x, y) => b.and(x, y), (x, y) => x & y],
      ['or', (b, x, y) => b.or(x, y), (x, y) => x | y],
      ['xor', (b, x, y) => b.xor(x, y), (x, y) => x ^ y],
      ['xnor', (b, x, y) => b.xnor(x, y), (x, y) => 1 - (x ^ y)],
      ['nor', (b, x, y) => b.nor(x, y), (x, y) => 1 - (x | y)],
    ];
    for (const [name, mk, ref] of ops) {
      const b = new Builder(2);
      const n = b.build([mk(b, b.input(0), b.input(1))]);
      analyze(n);
      for (let v = 0; v < 4; v++) expect(Number(run(n, v)), name).toBe(ref(v & 1, v >> 1));
    }
  });

  it('mux', () => {
    const b = new Builder(3);
    const n = b.build([b.mux(b.input(0), b.input(1), b.input(2))]);
    for (let v = 0; v < 8; v++) {
      const s = v & 1, x = (v >> 1) & 1, y = (v >> 2) & 1;
      expect(Number(run(n, v))).toBe(s ? y : x);
    }
  });

  it('8-bit adder with carry, all 65,536 inputs', () => {
    const b = new Builder(16);
    const n = b.build(b.add(b.inputs(0, 8), b.inputs(8, 8)));
    const f = compile(n);
    for (let x = 0; x < 256; x++)
      for (let y = 0; y < 256; y++) expect(Number(bitsToInt(f(intToBits(x | (y << 8), 16))))).toBe(x + y);
  });

  it('eq and eqConst', () => {
    const b = new Builder(8);
    const n = b.build([b.eq(b.inputs(0, 4), b.inputs(4, 4)), b.eqConst(b.inputs(0, 4), intToBits(9, 4))]);
    for (let v = 0; v < 256; v++) {
      const lo = v & 15, hi = v >> 4;
      expect(Number(run(n, v))).toBe((lo === hi ? 1 : 0) | (lo === 9 ? 2 : 0));
    }
  });

  it('constant folding and hashing keep circuits small', () => {
    const b = new Builder(2);
    const x = b.input(0);
    expect(b.and(x, 1)).toBe(x);
    expect(b.xor(x, 0)).toBe(x);
    expect(b.not(b.not(x))).toBe(x);
    expect(b.nand(x, b.input(1))).toBe(b.nand(b.input(1), x));
    expect(b.gateCount).toBe(2); // not(x) and nand(x, y) only
  });

  it('outputs that are inputs or shared get NOT-NOT buffers and stay correct', () => {
    const b = new Builder(2);
    const x = b.input(0);
    const t = b.and(x, b.input(1));
    const n = b.build([x, t, b.or(t, b.input(1))]);
    analyze(n);
    for (let v = 0; v < 4; v++) {
      const p = v & 1, q = v >> 1;
      expect(Number(run(n, v))).toBe(p | ((p & q) << 1) | (((p & q) | q) << 2));
    }
  });

  it('random emission order gives the same function', () => {
    const b = new Builder(16);
    const sum = b.add(b.inputs(0, 8), b.inputs(8, 8));
    const n1 = b.build(sum);
    const n2 = b.build(sum, new Rng('order'));
    expect(n2.elements).not.toEqual(n1.elements);
    const f1 = compile(n1), f2 = compile(n2);
    const r = new Rng('vals');
    for (let i = 0; i < 2000; i++) {
      const v = intToBits(r.u32() & 0xffff, 16);
      expect(f2(v)).toEqual(f1(v));
    }
  });
});

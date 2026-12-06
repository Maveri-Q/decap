import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  analyze,
  bitsToInt,
  compile,
  decode,
  encode,
  evalPacked,
  evalSliced,
  flatten,
  fromHex,
  hexToBytes,
  intToBits,
  NetlistError,
  packBits,
  stepPacked,
  bytesToHex,
  unpackBits,
  type Netlist,
  type RefResolver,
} from '../src/netlist.js';

// Official TAP-02 vectors (TapeOutProtocol/TAPs assets/tap-02/vectors.json,
// SHA-256 1a02f5cf...203b, matching the hash published in TAP-02).
const V = JSON.parse(readFileSync(new URL('./fixtures/tap02-vectors.json', import.meta.url), 'utf8'));

interface VecRef { cpu: string; id: number; nIn: number; nOut: number; netlist: string }
function resolverFor(refs: VecRef[]): RefResolver {
  const cpus = new Set(refs.map((r) => r.cpu.toLowerCase()));
  return {
    isCPU: (cpu) => cpus.has(cpu.toLowerCase()),
    get: (cpu, id) => {
      const r = refs.find((x) => x.cpu.toLowerCase() === cpu.toLowerCase() && BigInt(x.id) === id);
      return r ? fromHex(r.netlist, r.nIn, r.nOut) : undefined;
    },
  };
}
const strip = (h: string) => h.replace(/^0x/, '');

describe('TAP-02 official vectors: valid netlists', () => {
  for (const v of V.valid) {
    it(`${v.name}: decode/encode round trip and sizes`, () => {
      const refs = resolverFor(v.refs);
      const n = fromHex(v.netlist, v.nIn, v.nOut);
      expect(bytesToHex(encode(n.elements))).toBe(v.netlist.toLowerCase());
      expect(analyze(n, refs).nState).toBe(v.nState);
    });
    if (v.truthTable) {
      it(`${v.name}: full truth table matches`, () => {
        const refs = resolverFor(v.refs);
        const n = fromHex(v.netlist, v.nIn, v.nOut);
        for (const row of v.truthTable) {
          expect(strip(bytesToHex(evalPacked(n, hexToBytes(row.inputs), refs)))).toBe(row.outputs);
        }
      });
    }
    if (v.beats) {
      it(`${v.name}: every beat matches`, () => {
        const refs = resolverFor(v.refs);
        const n = fromHex(v.netlist, v.nIn, v.nOut);
        for (const b of v.beats) {
          const r = stepPacked(n, hexToBytes(b.state), hexToBytes(b.inputs), refs);
          expect(strip(bytesToHex(r.newState))).toBe(b.newState);
          expect(strip(bytesToHex(r.outputs))).toBe(b.outputs);
        }
      });
    }
  }
});

describe('TAP-02 official vectors: ill-formed netlists are rejected', () => {
  for (const v of V.illFormed) {
    it(v.name, () => {
      const refs = resolverFor(v.refs ?? []);
      expect(() => {
        const n = fromHex(v.netlist, v.nIn, v.nOut);
        analyze(n, refs);
      }).toThrow(NetlistError);
    });
  }
});

describe('TAP-02 official vectors: packing edge cases', () => {
  const nand = V.valid.find((x: { name: string }) => x.name === V.packingEdgeCases.circuit);
  const n = fromHex(nand.netlist, nand.nIn, nand.nOut);
  for (const c of V.packingEdgeCases.cases) {
    it(c.case, () => {
      expect(strip(bytesToHex(evalPacked(n, hexToBytes(c.inputs))))).toBe(c.outputs);
    });
  }
});

describe('specific revert reasons (match the contract)', () => {
  const cases: [string, Netlist, string][] = [
    ['forward NAND', { nIn: 2, nOut: 1, elements: [{ op: 'NAND', a: 2, b: 4 }] }, 'NAND: future signal'],
    ['self NAND', { nIn: 2, nOut: 1, elements: [{ op: 'NAND', a: 4, b: 2 }] }, 'NAND: future signal'],
    ['latch out of range', { nIn: 1, nOut: 1, elements: [{ op: 'LATCH', d: 4 }] }, 'LATCH d out of range'],
    ['no outputs', { nIn: 1, nOut: 0, elements: [{ op: 'NAND', a: 2, b: 2 }] }, 'no outputs'],
    ['identity', { nIn: 1, nOut: 1, elements: [] }, 'too few signals for outputs'],
  ];
  for (const [name, n, reason] of cases) {
    it(name, () => expect(() => analyze(n)).toThrow(reason));
  }
  it('latch may point forward (feedback)', () => {
    const n: Netlist = { nIn: 1, nOut: 1, elements: [{ op: 'LATCH', d: 4 }, { op: 'NAND', a: 2, b: 3 }] };
    expect(analyze(n).nState).toBe(1);
  });
  it('bad opcode and truncated record', () => {
    expect(() => decode(hexToBytes('0x05'))).toThrow('bad opcode');
    expect(() => decode(hexToBytes('0x000000020000'))).toThrow('truncated record');
  });
});

describe('bit helpers', () => {
  it('pack/unpack LSB first', () => {
    expect(bytesToHex(packBits([1, 1, 0, 0, 0, 0, 0, 0, 1]))).toBe('0x0301');
    expect(unpackBits(hexToBytes('0x0301'), 9)).toEqual([1, 1, 0, 0, 0, 0, 0, 0, 1]);
    expect(unpackBits(new Uint8Array(), 3)).toEqual([0, 0, 0]);
  });
  it('int <-> bits', () => {
    expect(intToBits(6, 4)).toEqual([0, 1, 1, 0]);
    expect(bitsToInt([0, 1, 1, 0])).toBe(6n);
    expect(bitsToInt(intToBits(0xdeadbeefcafen, 48))).toBe(0xdeadbeefcafen);
  });
});

describe('flatten and fast evaluators agree with the spec evaluator', () => {
  const pop = V.valid.find((x: { name: string }) => x.name === 'popcount8_3151');
  const n = fromHex(pop.netlist, pop.nIn, pop.nOut);

  it('compile() matches evalPacked on all 256 inputs of popcount8', () => {
    const f = compile(flatten(n));
    for (let x = 0; x < 256; x++) {
      const want = unpackBits(evalPacked(n, Uint8Array.of(x)), 4);
      expect(f(intToBits(x, 8))).toEqual(want);
      expect(Number(bitsToInt(want))).toBe(intToBits(x, 8).reduce((a, b) => a + b, 0));
    }
  });

  it('evalSliced matches on all 256 inputs (8 words of 32 cases)', () => {
    const flat = flatten(n);
    for (let w = 0; w < 8; w++) {
      const inWords = Array.from({ length: 8 }, (_, i) => {
        let word = 0;
        for (let j = 0; j < 32; j++) if (((w * 32 + j) >> i) & 1) word |= 1 << j;
        return word;
      });
      const out = evalSliced(flat, inWords);
      for (let j = 0; j < 32; j++) {
        const x = w * 32 + j;
        const got = Array.from(out, (word) => (word >>> j) & 1);
        expect(got).toEqual(unpackBits(evalPacked(n, Uint8Array.of(x)), 4));
      }
    }
  });

  it('flatten inlines REFs with identical behaviour (ref_with_state)', () => {
    const v = V.valid.find((x: { name: string }) => x.name === 'ref_with_state');
    const refs = resolverFor(v.refs);
    const n2 = fromHex(v.netlist, v.nIn, v.nOut);
    const flat = flatten(n2, refs);
    expect(flat.elements.every((e) => e.op !== 'REF')).toBe(true);
    expect(analyze(flat).nState).toBe(v.nState);
    for (const b of v.beats) {
      const r = stepPacked(flat, hexToBytes(b.state), hexToBytes(b.inputs));
      expect(strip(bytesToHex(r.newState))).toBe(b.newState);
      expect(strip(bytesToHex(r.outputs))).toBe(b.outputs);
    }
  });
});

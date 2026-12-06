/**
 * TAP-02 netlist format: encode, decode, well-formedness check and evaluation.
 *
 * Spec: TapeOutProtocol/TAPs, TAPs/TAP-02.md (Draft, updated 2026-10-04).
 * Verified for DECAP against X Layer mainnet on 2026-12-04 (docs/TAPEOUT_NOTES.md §4).
 *
 * Signals: 0 = const 0, 1 = const 1, 2..2+nIn-1 = inputs, then each element's
 * outputs in record order. All multi-byte integers are big-endian.
 */

export type Element =
  | { op: 'NAND'; a: number; b: number }
  | { op: 'LATCH'; d: number }
  | { op: 'REF'; cpu: string; id: bigint; nIns: number; nOuts: number; ins: number[] };

export interface Netlist {
  nIn: number;
  nOut: number;
  elements: Element[];
}

/** Looks up REF targets. `cpu` is a lowercase 0x-prefixed address. */
export interface RefResolver {
  isCPU(cpu: string): boolean;
  get(cpu: string, id: bigint): Netlist | undefined;
}

export interface Analysis {
  /** Total signal count S. */
  signals: number;
  /** Total state bits, including REF sub-circuits. */
  nState: number;
  /** NAND + LATCH count, flattened through REFs (what `circuitInfo` reports). */
  gateCount: number;
  /** NAND + LATCH records at the top level (what `tapeout` burns). */
  nandCount: number;
  latchCount: number;
  refCount: number;
}

export class NetlistError extends Error {
  constructor(public readonly reason: string) {
    super(reason);
    this.name = 'NetlistError';
  }
}

const MAX_PINS = 65_536;
const NO_REFS: RefResolver = { isCPU: () => false, get: () => undefined };

// ---------------------------------------------------------------- bytes / hex

export function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith('0x') || hex.startsWith('0X') ? hex.slice(2) : hex;
  if (h.length % 2 !== 0 || /[^0-9a-fA-F]/.test(h)) throw new Error(`bad hex: ${hex.slice(0, 20)}`);
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 * i, 2 * i + 2), 16);
  return out;
}

export function bytesToHex(b: Uint8Array, prefix = true): string {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return prefix ? '0x' + s : s;
}

// ---------------------------------------------------------------- bit packing (TAP-02 §5)

/** Packs bits LSB-first into exactly ceil(n/8) bytes. */
export function packBits(bits: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bits.length; i++) if (bits[i]) out[i >> 3]! |= 1 << (i & 7);
  return out;
}

/** Reads n bits LSB-first, leniently: missing bytes read as 0, extra bytes are ignored. */
export function unpackBits(bytes: Uint8Array, n: number): number[] {
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const byte = bytes[i >> 3];
    out[i] = byte === undefined ? 0 : (byte >> (i & 7)) & 1;
  }
  return out;
}

/** Bits of a non-negative integer, LSB first. */
export function intToBits(x: bigint | number, n: number): number[] {
  let v = BigInt(x);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    out.push(Number(v & 1n));
    v >>= 1n;
  }
  return out;
}

export function bitsToInt(bits: ArrayLike<number>): bigint {
  let v = 0n;
  for (let i = bits.length - 1; i >= 0; i--) v = (v << 1n) | BigInt(bits[i] ? 1 : 0);
  return v;
}

// ---------------------------------------------------------------- encode / decode (TAP-02 §2)

const u24 = (b: Uint8Array, i: number) => (b[i]! << 16) | (b[i + 1]! << 8) | b[i + 2]!;

export function decode(nl: Uint8Array): Element[] {
  const out: Element[] = [];
  let i = 0;
  while (i < nl.length) {
    const op = nl[i]!;
    if (op === 0x00) {
      if (i + 7 > nl.length) throw new NetlistError('truncated record');
      out.push({ op: 'NAND', a: u24(nl, i + 1), b: u24(nl, i + 4) });
      i += 7;
    } else if (op === 0x01) {
      if (i + 4 > nl.length) throw new NetlistError('truncated record');
      out.push({ op: 'LATCH', d: u24(nl, i + 1) });
      i += 4;
    } else if (op === 0x02) {
      if (i + 31 > nl.length) throw new NetlistError('truncated record');
      const cpu = bytesToHex(nl.subarray(i + 1, i + 21));
      let id = 0n;
      for (let k = 0; k < 8; k++) id = (id << 8n) | BigInt(nl[i + 21 + k]!);
      const nIns = nl[i + 29]!;
      const nOuts = nl[i + 30]!;
      if (i + 31 + 3 * nIns > nl.length) throw new NetlistError('truncated record');
      const ins: number[] = [];
      for (let k = 0; k < nIns; k++) ins.push(u24(nl, i + 31 + 3 * k));
      out.push({ op: 'REF', cpu, id, nIns, nOuts, ins });
      i += 31 + 3 * nIns;
    } else {
      throw new NetlistError('bad opcode');
    }
  }
  return out;
}

function putU24(out: number[], v: number) {
  if (!Number.isInteger(v) || v < 0 || v >= 1 << 24) throw new NetlistError(`signal out of u24 range: ${v}`);
  out.push((v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
}

export function encode(elements: Element[]): Uint8Array {
  const out: number[] = [];
  for (const e of elements) {
    if (e.op === 'NAND') {
      out.push(0x00);
      putU24(out, e.a);
      putU24(out, e.b);
    } else if (e.op === 'LATCH') {
      out.push(0x01);
      putU24(out, e.d);
    } else {
      if (e.ins.length !== e.nIns || e.nIns > 255 || e.nOuts > 255) throw new NetlistError('REF size');
      out.push(0x02, ...hexToBytes(e.cpu));
      for (let k = 7; k >= 0; k--) out.push(Number((e.id >> BigInt(8 * k)) & 0xffn));
      out.push(e.nIns, e.nOuts);
      for (const s of e.ins) putU24(out, s);
    }
  }
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------- well-formedness (TAP-02 §3)

/**
 * Checks a netlist the way `tapeout` does, in record order, and returns its sizes.
 * Throws NetlistError with the contract's revert reason on the first failure.
 */
export function analyze(n: Netlist, refs: RefResolver = NO_REFS, depth = 0): Analysis {
  if (depth > 64) throw new NetlistError('REF depth');
  if (n.nOut === 0) throw new NetlistError('no outputs');
  if (n.nIn < 0 || n.nIn > MAX_PINS || n.nOut > MAX_PINS) throw new NetlistError('too many pins');

  // First pass: total signal count, needed for the LATCH range check.
  let signals = 2 + n.nIn;
  for (const e of n.elements) signals += e.op === 'REF' ? e.nOuts : 1;

  let next = 2 + n.nIn;
  let nState = 0;
  let gateCount = 0;
  let nandCount = 0;
  let latchCount = 0;
  let refCount = 0;
  for (const e of n.elements) {
    if (e.op === 'NAND') {
      if (e.a >= next || e.b >= next) throw new NetlistError('NAND: future signal');
      nandCount++;
      gateCount++;
      next += 1;
    } else if (e.op === 'LATCH') {
      if (e.d >= signals) throw new NetlistError('LATCH d out of range');
      latchCount++;
      gateCount++;
      nState++;
      next += 1;
    } else {
      if (e.ins.some((s) => s >= next)) throw new NetlistError('REF: future signal');
      if (!refs.isCPU(e.cpu)) throw new NetlistError('REF: target not a registered CPU');
      const sub = refs.get(e.cpu, e.id);
      if (!sub) throw new NetlistError('no circuit');
      if (sub.nIn !== e.nIns || sub.nOut !== e.nOuts) throw new NetlistError('REF: pin mismatch');
      const a = analyze(sub, refs, depth + 1);
      refCount++;
      gateCount += a.gateCount;
      nState += a.nState;
      next += e.nOuts;
    }
  }
  if (2 + n.nIn + n.nOut > signals) throw new NetlistError('too few signals for outputs');
  if (nState > 1 << 24 || gateCount > 0xffffffff) throw new NetlistError('size overflow');
  return { signals, nState, gateCount, nandCount, latchCount, refCount };
}

// ---------------------------------------------------------------- one beat (TAP-02 §4)

export interface BeatResult {
  newState: number[];
  outputs: number[];
}

/** Runs one beat. `state` and `inputs` are bit arrays (missing bits read as 0). */
export function beat(
  n: Netlist,
  state: ArrayLike<number>,
  inputs: ArrayLike<number>,
  refs: RefResolver = NO_REFS,
): BeatResult {
  const s: number[] = [0, 1];
  for (let i = 0; i < n.nIn; i++) s.push(inputs[i] ? 1 : 0);
  const latches: { stateIdx: number; d: number }[] = [];
  const newState: number[] = [];
  let st = 0;
  for (const e of n.elements) {
    if (e.op === 'NAND') {
      s.push(s[e.a]! & s[e.b]! ? 0 : 1);
    } else if (e.op === 'LATCH') {
      s.push(state[st] ? 1 : 0);
      latches.push({ stateIdx: st, d: e.d });
      newState[st] = 0;
      st++;
    } else {
      const sub = refs.get(e.cpu, e.id);
      if (!sub) throw new NetlistError('no circuit');
      const subState = analyze(sub, refs).nState;
      const sState: number[] = [];
      for (let k = 0; k < subState; k++) sState.push(state[st + k] ? 1 : 0);
      const r = beat(sub, sState, e.ins.map((i) => s[i]!), refs);
      for (let k = 0; k < subState; k++) newState[st + k] = r.newState[k]!;
      st += subState;
      s.push(...r.outputs);
    }
  }
  for (const l of latches) newState[l.stateIdx] = s[l.d]!;
  return { newState, outputs: s.slice(s.length - n.nOut) };
}

/** One beat with packed byte vectors, like the contract's `step`. */
export function stepPacked(n: Netlist, state: Uint8Array, inputs: Uint8Array, refs: RefResolver = NO_REFS) {
  const a = analyze(n, refs);
  const r = beat(n, unpackBits(state, a.nState), unpackBits(inputs, n.nIn), refs);
  return { newState: packBits(r.newState), outputs: packBits(r.outputs) };
}

/** Combinational evaluation with packed bytes, like the contract's `eval`. */
export function evalPacked(n: Netlist, inputs: Uint8Array, refs: RefResolver = NO_REFS): Uint8Array {
  if (analyze(n, refs).nState > 0) throw new NetlistError('has latch: use step');
  return packBits(beat(n, [], unpackBits(inputs, n.nIn), refs).outputs);
}

// ---------------------------------------------------------------- flattening and fast evaluation

/**
 * Inlines every REF, giving an equivalent NAND/LATCH-only netlist with the same
 * state layout (REF state blocks are inlined in record order).
 */
export function flatten(n: Netlist, refs: RefResolver = NO_REFS): Netlist {
  const out: Element[] = [];
  const nIn = n.nIn;
  // Inline `c` with its inputs wired to `inSig` (signals in the output netlist); returns output signals.
  const inline = (c: Netlist, inSig: number[], depth: number): number[] => {
    if (depth > 64) throw new NetlistError('REF depth');
    const map: number[] = [0, 1, ...inSig];
    const pendingLatches: { idx: number; d: number }[] = [];
    for (const e of c.elements) {
      if (e.op === 'NAND') {
        out.push({ op: 'NAND', a: map[e.a]!, b: map[e.b]! });
        map.push(2 + nIn + out.length - 1);
      } else if (e.op === 'LATCH') {
        out.push({ op: 'LATCH', d: -1 }); // d patched below, once every local signal is known
        pendingLatches.push({ idx: out.length - 1, d: e.d });
        map.push(2 + nIn + out.length - 1);
      } else {
        const sub = refs.get(e.cpu, e.id);
        if (!sub) throw new NetlistError('no circuit');
        map.push(...inline(sub, e.ins.map((i) => map[i]!), depth + 1));
      }
    }
    for (const p of pendingLatches) (out[p.idx] as { op: 'LATCH'; d: number }).d = map[p.d]!;
    return map.slice(map.length - c.nOut);
  };
  const top = inline(n, Array.from({ length: nIn }, (_, i) => 2 + i), 0);
  // Outputs must be the last nOut signals: append NOT-NOT buffers where they are not.
  const total = 2 + nIn + out.length;
  const alreadyLast = top.every((sig, k) => sig === total - n.nOut + k);
  if (!alreadyLast) {
    for (const sig of top) {
      out.push({ op: 'NAND', a: sig, b: sig });
    }
    const firstNot = 2 + nIn + out.length - top.length;
    for (let k = 0; k < top.length; k++) out.push({ op: 'NAND', a: firstNot + k, b: firstNot + k });
  }
  return { nIn, nOut: n.nOut, elements: out };
}

/**
 * Bit-sliced evaluation of a flat, combinational netlist: 32 input vectors at once.
 * `inWords[i]` holds input i for 32 cases (bit j = case j). Returns one word per output.
 */
export function evalSliced(flat: Netlist, inWords: ArrayLike<number>): Int32Array {
  const S = 2 + flat.nIn + flat.elements.length;
  const s = new Int32Array(S);
  s[0] = 0;
  s[1] = -1;
  for (let i = 0; i < flat.nIn; i++) s[2 + i] = inWords[i]! | 0;
  let k = 2 + flat.nIn;
  for (const e of flat.elements) {
    if (e.op !== 'NAND') throw new NetlistError('evalSliced needs a flat combinational netlist');
    s[k++] = ~(s[e.a]! & s[e.b]!);
  }
  return s.slice(S - flat.nOut);
}

/** A compiled single-case evaluator for flat combinational netlists (fast for exhaustive tests). */
export function compile(flat: Netlist): (inputs: ArrayLike<number>) => number[] {
  const S = 2 + flat.nIn + flat.elements.length;
  const a = new Int32Array(flat.elements.length);
  const b = new Int32Array(flat.elements.length);
  flat.elements.forEach((e, i) => {
    if (e.op !== 'NAND') throw new NetlistError('compile needs a flat combinational netlist');
    a[i] = e.a;
    b[i] = e.b;
  });
  const s = new Uint8Array(S);
  return (inputs) => {
    s[0] = 0;
    s[1] = 1;
    for (let i = 0; i < flat.nIn; i++) s[2 + i] = inputs[i] ? 1 : 0;
    const base = 2 + flat.nIn;
    for (let i = 0; i < a.length; i++) s[base + i] = s[a[i]!]! & s[b[i]!]! ? 0 : 1;
    return Array.from(s.subarray(S - flat.nOut));
  };
}

/** Convenience: parse a hex netlist with its pin counts. */
export function fromHex(hex: string, nIn: number, nOut: number): Netlist {
  return { nIn, nOut, elements: decode(hexToBytes(hex)) };
}

export function toHex(n: Netlist): string {
  return bytesToHex(encode(n.elements));
}

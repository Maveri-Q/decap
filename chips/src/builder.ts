/**
 * A small NAND circuit builder with constant folding, structural hashing and
 * dead-gate removal, emitting TAP-02 netlists.
 *
 * Signals are builder node ids: 0 = const 0, 1 = const 1, 2..2+nIn-1 = inputs.
 */
import type { Element, Netlist } from './netlist.js';
import type { Rng } from './rng.js';

export type Sig = number;

export class Builder {
  /** Gate inputs, indexed by node id - (2 + nIn). */
  private a: number[] = [];
  private b: number[] = [];
  private hash = new Map<string, Sig>();
  /** If set, structural hashing is off (used to keep deliberately redundant logic). */
  noHash = false;

  constructor(public readonly nIn: number) {}

  get ZERO(): Sig {
    return 0;
  }
  get ONE(): Sig {
    return 1;
  }

  input(i: number): Sig {
    if (i < 0 || i >= this.nIn) throw new Error(`no input ${i}`);
    return 2 + i;
  }

  inputs(from = 0, count = this.nIn - from): Sig[] {
    return Array.from({ length: count }, (_, k) => this.input(from + k));
  }

  get gateCount(): number {
    return this.a.length;
  }

  private isGate(s: Sig) {
    return s >= 2 + this.nIn;
  }

  /** If s = NOT(x) (a NAND with both inputs x), returns x. */
  private notOf(s: Sig): Sig | undefined {
    if (!this.isGate(s)) return undefined;
    const i = s - 2 - this.nIn;
    return this.a[i] === this.b[i] ? this.a[i] : undefined;
  }

  nand(x: Sig, y: Sig): Sig {
    if (x === 0 || y === 0) return 1;
    if (x === 1 && y === 1) return 0;
    if (x === 1) return this.not(y);
    if (y === 1) return this.not(x);
    if (x === y) return this.not(x);
    return this.raw(x, y);
  }

  not(x: Sig): Sig {
    if (x === 0) return 1;
    if (x === 1) return 0;
    const inner = this.notOf(x);
    if (inner !== undefined && !this.noHash) return inner;
    return this.raw(x, x);
  }

  /** Adds a NAND gate (with hashing unless noHash). */
  raw(x: Sig, y: Sig): Sig {
    const [p, q] = x <= y ? [x, y] : [y, x];
    const key = `${p},${q}`;
    if (!this.noHash) {
      const hit = this.hash.get(key);
      if (hit !== undefined) return hit;
    }
    this.a.push(p);
    this.b.push(q);
    const s = 2 + this.nIn + this.a.length - 1;
    if (!this.noHash) this.hash.set(key, s);
    return s;
  }

  and(x: Sig, y: Sig): Sig {
    return this.not(this.nand(x, y));
  }
  or(x: Sig, y: Sig): Sig {
    return this.nand(this.not(x), this.not(y));
  }
  nor(x: Sig, y: Sig): Sig {
    return this.not(this.or(x, y));
  }
  xor(x: Sig, y: Sig): Sig {
    if (x === 0) return y;
    if (y === 0) return x;
    if (x === 1) return this.not(y);
    if (y === 1) return this.not(x);
    if (x === y) return 0;
    const t = this.nand(x, y);
    return this.nand(this.nand(x, t), this.nand(y, t));
  }
  xnor(x: Sig, y: Sig): Sig {
    return this.not(this.xor(x, y));
  }
  /** s ? y : x */
  mux(s: Sig, x: Sig, y: Sig): Sig {
    return this.nand(this.nand(x, this.not(s)), this.nand(y, s));
  }

  /** AND of many signals, as a balanced tree (or a random tree if rng is given). */
  andAll(xs: Sig[], rng?: Rng): Sig {
    return this.reduce(xs, (p, q) => this.and(p, q), 1, rng);
  }
  orAll(xs: Sig[], rng?: Rng): Sig {
    return this.reduce(xs, (p, q) => this.or(p, q), 0, rng);
  }
  private reduce(xs: Sig[], op: (p: Sig, q: Sig) => Sig, empty: Sig, rng?: Rng): Sig {
    let level = [...xs];
    if (level.length === 0) return empty;
    while (level.length > 1) {
      if (rng) rng.shuffle(level);
      const next: Sig[] = [];
      for (let i = 0; i + 1 < level.length; i += 2) next.push(op(level[i]!, level[i + 1]!));
      if (level.length % 2) next.push(level[level.length - 1]!);
      level = next;
    }
    return level[0]!;
  }

  /** 1 iff the word x equals the constant bits c (LSB first). */
  eqConst(x: Sig[], c: number[], rng?: Rng): Sig {
    return this.andAll(
      x.map((s, i) => (c[i] ? s : this.not(s))),
      rng,
    );
  }

  /** 1 iff words x and y are equal. */
  eq(x: Sig[], y: Sig[], rng?: Rng): Sig {
    return this.andAll(
      x.map((s, i) => this.xnor(s, y[i]!)),
      rng,
    );
  }

  /** Full adder, 9 NAND. Returns [sum, carry]. */
  fullAdd(x: Sig, y: Sig, c: Sig): [Sig, Sig] {
    if (c === 0) return this.halfAdd(x, y);
    const t1 = this.nand(x, y);
    const s1 = this.nand(this.nand(x, t1), this.nand(y, t1)); // x xor y
    const t4 = this.nand(s1, c);
    const sum = this.nand(this.nand(s1, t4), this.nand(c, t4));
    const carry = this.nand(t4, t1);
    return [sum, carry];
  }
  halfAdd(x: Sig, y: Sig): [Sig, Sig] {
    return [this.xor(x, y), this.and(x, y)];
  }

  /** Ripple-carry addition modulo 2^n (words LSB first). */
  addMod(x: Sig[], y: Sig[]): Sig[] {
    const out: Sig[] = [];
    let c: Sig = 0;
    for (let i = 0; i < x.length; i++) {
      const [s, co] = this.fullAdd(x[i]!, y[i]!, c);
      out.push(s);
      c = co;
    }
    return out;
  }
  /** Ripple-carry addition with carry out (n+1 bits). */
  add(x: Sig[], y: Sig[], cin: Sig = 0): Sig[] {
    const out: Sig[] = [];
    let c: Sig = cin;
    for (let i = 0; i < x.length; i++) {
      const [s, co] = this.fullAdd(x[i]!, y[i]!, c);
      out.push(s);
      c = co;
    }
    out.push(c);
    return out;
  }

  xorWords(x: Sig[], y: Sig[]): Sig[] {
    return x.map((s, i) => this.xor(s, y[i]!));
  }

  constWord(v: bigint | number, n: number): Sig[] {
    const b = BigInt(v);
    return Array.from({ length: n }, (_, i) => Number((b >> BigInt(i)) & 1n) as Sig);
  }

  /**
   * Emits a netlist with the given outputs. Only gates the outputs depend on are kept.
   * If rng is given, gates are emitted in a random valid (topological) order.
   * TAP-02 requires outputs to be the last nOut signals: a single output gate is moved
   * last when nothing else uses it; otherwise NOT-NOT buffers are appended.
   */
  build(outputs: Sig[], rng?: Rng): Netlist {
    const base = 2 + this.nIn;
    const n = this.a.length;
    const live = new Uint8Array(n);
    const stack = outputs.filter((s) => s >= base);
    while (stack.length) {
      const s = stack.pop()!;
      const i = s - base;
      if (live[i]) continue;
      live[i] = 1;
      for (const p of [this.a[i]!, this.b[i]!]) if (p >= base && !live[p - base]) stack.push(p);
    }
    // Users of each live gate (for the "can the output gate go last" check and random order).
    const users: number[][] = Array.from({ length: n }, () => []);
    const indeg = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      if (!live[i]) continue;
      for (const p of new Set([this.a[i]!, this.b[i]!])) {
        if (p >= base) {
          users[p - base]!.push(i);
          indeg[i]!++;
        }
      }
    }
    const outGates = outputs.map((s) => (s >= base ? s - base : -1));
    // Outputs that can be emitted last, in order, without buffers.
    const distinct = new Set(outGates).size === outGates.length;
    // Safe only when every output is a distinct gate that no other gate reads.
    const canMoveLast = distinct && outGates.every((g) => g >= 0 && users[g]!.length === 0);
    const deferred = new Set(canMoveLast ? outGates : []);

    // Topological order (Kahn), random tie-breaking if rng is given.
    const order: number[] = [];
    const ready: number[] = [];
    for (let i = 0; i < n; i++) if (live[i] && indeg[i] === 0 && !deferred.has(i)) ready.push(i);
    const deg = Int32Array.from(indeg);
    while (ready.length) {
      const k = rng ? rng.int(ready.length) : 0;
      const i = rng ? ready.splice(k, 1)[0]! : ready.shift()!;
      order.push(i);
      for (const u of users[i]!) if (--deg[u]! === 0 && !deferred.has(u)) ready.push(u);
    }
    if (canMoveLast) order.push(...outGates);

    const remap = new Map<number, number>();
    const mapSig = (s: Sig) => (s < base ? s : remap.get(s - base)!);
    const elements: Element[] = [];
    for (const i of order) {
      elements.push({ op: 'NAND', a: mapSig(this.a[i]!), b: mapSig(this.b[i]!) });
      remap.set(i, base + elements.length - 1);
    }
    if (!canMoveLast) {
      // NOT-NOT buffer per output, so outputs are the last nOut signals (inputs/constants included).
      const outs = outputs.map(mapSig);
      for (const s of outs) elements.push({ op: 'NAND', a: s, b: s });
      const first = base + elements.length - outs.length;
      for (let k = 0; k < outs.length; k++) elements.push({ op: 'NAND', a: first + k, b: first + k });
    }
    return { nIn: this.nIn, nOut: outputs.length, elements };
  }
}

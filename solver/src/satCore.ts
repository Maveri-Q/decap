/**
 * SAT layer: MiniSat (via the logic-solver package's Emscripten build) and a
 * Tseitin encoder for TAP-02 netlists. No Node or browser APIs here, so it runs in both.
 *
 * Literals are DIMACS-style signed integers: v is "variable v is true", -v is "false".
 */
import type { Netlist } from '../../chips/src/netlist.js';

interface RawMiniSat {
  addClause(terms: number[]): boolean;
  ensureVar(v: number): void;
  solve(): boolean;
  solveAssuming(v: number): boolean;
  getSolution(): (boolean | null)[];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
let sourceOf: (() => string) | undefined;

/**
 * Tells the SAT layer how to get the text of logic-solver's minisat.js.
 * Node: src/sat.ts reads it from node_modules. Browser: the web app imports it as a string.
 */
export function setMiniSatSource(fn: () => string): void {
  sourceOf = fn;
}

const DEFAULT_HEAP = 67_108_864; // the build's fixed 64 MB heap
const factories = new Map<number, () => any>();

/**
 * Loads logic-solver's Emscripten MiniSat with a chosen heap size. The build has a fixed 64 MB
 * heap, which the SAT attack outgrows; we patch the constant in memory (node_modules is untouched).
 */
function factory(heapMB: number): () => any {
  const bytes = heapMB * 1024 * 1024;
  let f = factories.get(bytes);
  if (!f) {
    if (!sourceOf) throw new Error('MiniSat source not set: import solver/src/sat.ts (Node) or call setMiniSatSource');
    const src = sourceOf();
    const needle = 'Module["TOTAL_MEMORY"]||' + DEFAULT_HEAP;
    if (!src.includes(needle)) throw new Error('unexpected minisat.js build: cannot set heap size');
    const patched = src.replace(needle, 'Module["TOTAL_MEMORY"]||' + bytes);
    const mod: { exports?: unknown } = {};
    new Function('module', patched)(mod);
    f = mod.exports as () => any;
    factories.set(bytes, f);
  }
  return f;
}

/** Minimal port of logic-solver's minisat_wrapper.js on top of a chosen heap size. */
class MiniSat implements RawMiniSat {
  private readonly C: any;
  constructor(heapMB: number) {
    this.C = factory(heapMB)();
    this.C._createTheSolver();
  }
  private withStack<T>(fn: () => T): T {
    const sp = this.C.Runtime.stackSave();
    try {
      return fn();
    } finally {
      this.C.Runtime.stackRestore(sp);
    }
  }
  addClause(terms: number[]): boolean {
    return this.withStack(() => {
      const ptr = this.C.allocate((terms.length + 1) * 4, 'i32', this.C.ALLOC_STACK);
      terms.forEach((t, i) => this.C.setValue(ptr + i * 4, t, 'i32'));
      this.C.setValue(ptr + terms.length * 4, 0, 'i32');
      return !!this.C._addClause(ptr);
    });
  }
  ensureVar(v: number): void {
    this.C._ensureVar(v);
  }
  solve(): boolean {
    return !!this.C._solve();
  }
  solveAssuming(v: number): boolean {
    return !!this.C._solveAssuming(v);
  }
  getSolution(): (boolean | null)[] {
    const n = this.C._getNumVars();
    const ptr = this.C._getSolution();
    const out: (boolean | null)[] = [null];
    for (let i = 0; i < n; i++) out.push(this.C.getValue(ptr + i, 'i8') === 0);
    return out;
  }
}

export class Sat {
  private readonly ms: RawMiniSat;
  private nVars = 0;
  private unsat = false;
  clauses = 0;
  /** A variable fixed to true (for constants). */
  readonly TRUE: number;

  /** `heapMB`: MiniSat memory (default 64, the build's own size; the SAT attack uses more). */
  constructor(heapMB = 64) {
    this.ms = new MiniSat(heapMB);
    this.TRUE = this.newVar();
    this.add([this.TRUE]);
  }

  get vars(): number {
    return this.nVars;
  }

  newVar(): number {
    return ++this.nVars;
  }

  add(clause: number[]): void {
    this.clauses++;
    if (!this.ms.addClause(clause)) this.unsat = true;
  }

  /** Solves; with `assume`, only under that literal (a positive variable). Returns null if UNSAT. */
  solve(assume?: number): boolean[] | null {
    if (this.unsat) return null;
    this.ms.ensureVar(this.nVars);
    const ok = assume === undefined ? this.ms.solve() : this.ms.solveAssuming(assume);
    if (!ok) {
      if (assume === undefined) this.unsat = true;
      return null;
    }
    const raw = this.ms.getSolution();
    return raw.map((b) => b === true);
  }

  /** Value of a literal in a model returned by solve(). */
  static value(model: boolean[], lit: number): number {
    const v = model[Math.abs(lit)] ?? false;
    return (lit > 0 ? v : !v) ? 1 : 0;
  }

  /** z <-> (a XOR b), returns z. */
  xor(a: number, b: number): number {
    const z = this.newVar();
    this.add([-a, -b, -z]);
    this.add([a, b, -z]);
    this.add([a, -b, z]);
    this.add([-a, b, z]);
    return z;
  }
}

/**
 * Tseitin-encodes a flat, combinational netlist (NAND only; flatten() inlines REFs).
 * `inputs` may pass literals to share between copies (the SAT attack does this);
 * otherwise fresh variables are made. 3 clauses per NAND.
 */
export function encode(sat: Sat, flat: Netlist, inputs?: number[]): { inputs: number[]; outputs: number[] } {
  if (inputs && inputs.length !== flat.nIn) throw new Error('input count mismatch');
  const ins = inputs ?? Array.from({ length: flat.nIn }, () => sat.newVar());
  const sig: number[] = [-sat.TRUE, sat.TRUE, ...ins];
  for (const e of flat.elements) {
    if (e.op !== 'NAND') throw new Error(`cannot encode ${e.op}: only flat combinational chips are supported`);
    const a = sig[e.a]!;
    const b = sig[e.b]!;
    const z = sat.newVar();
    // z = NOT(a AND b)
    sat.add([a, z]);
    sat.add([b, z]);
    sat.add([-a, -b, -z]);
    sig.push(z);
  }
  return { inputs: ins, outputs: sig.slice(sig.length - flat.nOut) };
}

/** Literal that is true iff `bit` is 1 (for fixing known bits). */
export const lit = (v: number, bit: number) => (bit ? v : -v);

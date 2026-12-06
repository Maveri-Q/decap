/// <reference lib="webworker" />
/**
 * Runs the same SAT attacks as the bot, inside the visitor's browser. Nothing is sent anywhere:
 * the chip netlists come in from the page, the answer goes back to the page.
 */
import minisatSource from 'logic-solver/minisat.js?raw';
import { setMiniSatSource } from '../../solver/src/satCore';
import { crackOutputOne, satAttack, keyErrors } from '../../solver/src/attacks';
import { compile, type Netlist } from '../../chips/src/netlist';

setMiniSatSource(() => minisatSource);

export type SolveRequest =
  | { kind: 'output-one'; chip: Netlist; known: [number, number][] }
  | { kind: 'sat'; locked: Netlist; oracle: Netlist; dataBits: number; known: [number, number][]; approx: boolean };

export type SolveReply =
  | { ok: true; answer: number[] | null; exact: boolean; dips: number; ms: number; wrong?: number; tested?: number }
  | { ok: false; error: string };

self.onmessage = (ev: MessageEvent<SolveRequest>) => {
  const req = ev.data;
  const t0 = performance.now();
  try {
    const known = new Map(req.known);
    if (req.kind === 'output-one') {
      const r = crackOutputOne(req.chip, known);
      post({ ok: true, answer: r.answer, exact: true, dips: 0, ms: performance.now() - t0 });
      return;
    }
    const oracle = compile(req.oracle);
    const r = satAttack(req.locked, (x) => oracle(x), req.dataBits, known, {
      maxIterations: 20_000,
      heapMB: 256,
      approx: req.approx ? { every: 8, queries: 2000, settle: 2 } : undefined,
    });
    let wrong: number | undefined;
    let tested: number | undefined;
    if (r.answer && !r.exact) {
      const e = keyErrors(req.locked, req.oracle, r.answer, req.dataBits, [], 1 << 18);
      wrong = e.wrong;
      tested = e.tested;
    }
    post({ ok: true, answer: r.answer, exact: r.exact, dips: r.dips.length, ms: performance.now() - t0, wrong, tested });
  } catch (e) {
    post({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
};

function post(r: SolveReply): void {
  (self as unknown as Worker).postMessage(r);
}

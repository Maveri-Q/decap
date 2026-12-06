/**
 * Cross-checks our simulator against real circuits on X Layer mainnet (read-only eth_call).
 * Opt-in because it needs the network: DECAP_CHAIN_TESTS=1 npx vitest run test/chain.test.ts
 */
import { describe, expect, it } from 'vitest';
import { Processor, Rpc, cpuAt, loadWithRefs } from '../src/chain.js';
import { analyze, evalPacked, encode, bytesToHex, packBits } from '../src/netlist.js';

const RUN = process.env.DECAP_CHAIN_TESTS === '1';
const CEREBR = '0xb04eb79d1a5eecaabaaff7b77d7c27578ee693ff';

// Deterministic pseudo-random inputs.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) >>> 16) & 1;
}

describe.skipIf(!RUN)('simulator matches on-chain eval (X Layer mainnet)', () => {
  const rpc = new Rpc();

  it('Cerebr and TapeOut CPU #0 combinational circuits: random inputs agree bit for bit', async () => {
    const block = '0x' + (await rpc.blockNumber()).toString(16); // pin all reads to one block
    const targets: { cpu: string; ids: number[] }[] = [];
    const cerebr = new Processor(rpc, CEREBR, block);
    const nC = await cerebr.circuitCount();
    targets.push({ cpu: CEREBR, ids: Array.from({ length: Math.min(nC, 20) }, (_, i) => i + 1) });
    const cpu0 = await cpuAt(rpc, 0);
    const p0 = new Processor(rpc, cpu0, block);
    const n0 = await p0.circuitCount();
    targets.push({ cpu: cpu0, ids: Array.from({ length: Math.min(n0, 20) }, (_, i) => i + 1) });

    let circuits = 0;
    let checks = 0;
    let withRefs = 0;
    for (const t of targets) {
      for (const id of t.ids) {
        const { netlist, refs } = await loadWithRefs(rpc, t.cpu, BigInt(id), block);
        const info = await new Processor(rpc, t.cpu, block).info(id);
        const a = analyze(netlist, refs);
        // Our analysis must agree with circuitInfo, and re-encoding must reproduce the bytes.
        expect(a.gateCount).toBe(info.gateCount);
        expect(a.nState).toBe(info.nState);
        const onchain = await new Processor(rpc, t.cpu, block).netlistBytes(id);
        expect(bytesToHex(encode(netlist.elements))).toBe(bytesToHex(onchain));
        if (a.nState > 0 || info.gateCount > 5000) continue;
        if (a.refCount > 0) withRefs++;
        circuits++;
        const r = rng(id * 7919 + t.cpu.length);
        for (let k = 0; k < 6; k++) {
          const bits = Array.from({ length: netlist.nIn }, () => r());
          const input = packBits(bits);
          const want = await new Processor(rpc, t.cpu, block).eval(id, input);
          expect(bytesToHex(evalPacked(netlist, input, refs))).toBe(bytesToHex(want));
          checks++;
        }
      }
    }
    console.log(`chain cross-check: ${circuits} circuits (${withRefs} with REF), ${checks} evals, all identical`);
    expect(circuits).toBeGreaterThanOrEqual(10);
  }, 600_000);
});

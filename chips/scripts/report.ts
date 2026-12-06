/**
 * Prints gate counts, depth and gas estimates for candidate chip sizes.
 * Usage: npx tsx scripts/report.ts
 * Gas figures are estimates (see chip.ts); confirm with eth_estimateGas on a fork before going live.
 */
import { generateCrackme, generateCrunchy, generateLocked, generateOracle, type Chip } from '../src/index.js';

const TAPEOUT_FEE_OKB = 0.0013;
const GAS_PRICE_GWEI = 0.02;
const okb = (gas: number) => (gas * GAS_PRICE_GWEI) / 1e9;

const rows: [string, Chip][] = [
  ['crackme width 32', generateCrackme('report', { width: 32 })],
  ['crackme width 64', generateCrackme('report', { width: 64 })],
  ['crackme width 128', generateCrackme('report', { width: 128 })],
  ['oracle ALU8', generateOracle()],
  ['locked ALU8, 16-bit key', generateLocked('report', { keyBits: 16 })],
  ['locked ALU8, 32-bit key', generateLocked('report', { keyBits: 32 })],
  ...[4, 6, 7, 8, 10, 12, 22].map((r) => [`crunchy SPECK32/64, ${r} rounds`, generateCrunchy('report', { rounds: r })] as [string, Chip]),
];

console.log('| Chip | Inputs | Gates | Depth | Netlist bytes | eval gas (est.) | tape-out gas (est.) | tape-out cost (OKB) |');
console.log('|---|---|---|---|---|---|---|---|');
for (const [name, c] of rows) {
  const m = c.metadata;
  const cost = TAPEOUT_FEE_OKB + okb(m.tapeoutGasEstimate);
  console.log(
    `| ${name} | ${m.nIn} | ${m.gateCount.toLocaleString()} | ${m.depth} | ${m.netlistBytes.toLocaleString()} | ` +
      `${(m.evalGasEstimate / 1e6).toFixed(2)}M | ${(m.tapeoutGasEstimate / 1e6).toFixed(2)}M | ${cost.toFixed(5)} |`,
  );
}

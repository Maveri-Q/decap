/**
 * Points the site at the LIVE arena on X Layer mainnet.
 * Usage (from web/): npx tsx scripts/mainnet-config.ts
 *
 * Writes public/config.json and public/chips.json from contracts/deployments/xlayer*.json, and copies
 * the bots' mainnet run logs (solver/runs/*chain196*) into public/runs/. Only public facts go in:
 * addresses, chip ids, gate counts, seed commitments. Run logs hold a salt only after the reveal
 * made it public on chain.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const pub = resolve(here, '../public');
const dep = JSON.parse(readFileSync(resolve(root, 'contracts/deployments/xlayer.json'), 'utf8'));
const extra = ['crunchy7b']
  .map((n) => resolve(root, `contracts/deployments/xlayer-${n}.json`))
  .filter(existsSync)
  .map((f) => JSON.parse(readFileSync(f, 'utf8')));

const CODE = 'https://github.com/Maveri-Q/decap/tree/main/solver';
// Our bot wallets (public addresses only).
const SAT_BOT = '0x2B21A4E115a8AfE0f5C06128a22D20eF95f51173';
const LLM_AGENT = '0x0686235B9b504978e32eA26392F4CD15a428084A';

const meta: Record<string, { family: string; scheme: string; testbed?: boolean }> = {
  oracle: { family: 'oracle', scheme: 'ALU8 (unlocked reference)' },
  crackme12: { family: 'crackme', scheme: 'Crackme' },
  crackme32: { family: 'crackme', scheme: 'Crackme' },
  locked16: { family: 'locked', scheme: 'RLL', testbed: true },
  sarlock: { family: 'locked', scheme: 'SARLock + RLL', testbed: true },
  antisat: { family: 'locked', scheme: 'Anti-SAT (type-0) + RLL', testbed: true },
  crunchy7: { family: 'crunchy', scheme: 'SPECK32/64, 7 rounds' },
  crunchy7b: { family: 'crunchy', scheme: 'SPECK32/64, 7 rounds' },
};

function secretsInfo(name: string) {
  // Public parts only (nIn, nOut). The file itself never leaves this machine.
  const s = JSON.parse(readFileSync(resolve(root, `secrets/mainnet/${name}.json`), 'utf8'));
  return { nIn: s.nIn as number, nOut: s.nOut as number };
}

const chips = Object.entries(dep.chips as Record<string, { circuitId: number; gates: number; seedCommitment: string }>).map(
  ([name, c]) => ({ processor: dep.processor, circuitId: String(c.circuitId), name, gates: c.gates, ...secretsInfo(name), seedCommitment: c.seedCommitment, ...meta[name]! }),
);
for (const e of extra) {
  const s = JSON.parse(readFileSync(resolve(root, `secrets/mainnet/${e.chip}.json`), 'utf8'));
  chips.push({ processor: dep.processor, circuitId: String(e.circuitId), name: e.chip, gates: e.gates, ...secretsInfo(e.chip), seedCommitment: s.seedCommitment, ...meta[e.chip]! });
}

const b = dep.bounties as Record<string, number>;
const config = {
  network: 'xlayer',
  label: 'X Layer mainnet',
  chainId: 196,
  rpc: 'https://rpc.xlayer.tech',
  arena: dep.arena,
  explorer: 'https://www.oklink.com/x-layer',
  nativeSymbol: 'OKB',
  bots: {
    [SAT_BOT.toLowerCase()]: { name: 'decap-solver (SAT baseline)', code: CODE, kind: 'sat-baseline' },
    [LLM_AGENT.toLowerCase()]: { name: 'decap-agent (LLM agent)', code: CODE, kind: 'llm-agent' },
  },
  testbed: { [String(b.locked16)]: 'RLL', [String(b.sarlock)]: 'SARLock + RLL', [String(b.antisat)]: 'Anti-SAT (type-0) + RLL' },
};

mkdirSync(pub, { recursive: true });
writeFileSync(resolve(pub, 'config.json'), JSON.stringify(config, null, 2) + '\n');
writeFileSync(resolve(pub, 'chips.json'), JSON.stringify({ note: 'DECAP chips on X Layer mainnet (from contracts/deployments).', chips }, null, 2) + '\n');

const runsOut = resolve(pub, 'runs');
mkdirSync(runsOut, { recursive: true });
const runsIn = resolve(root, 'solver/runs');
const logs = existsSync(runsIn) ? readdirSync(runsIn).filter((f) => f.includes('-chain196-')) : [];
for (const f of logs) copyFileSync(resolve(runsIn, f), resolve(runsOut, f));
const index = readdirSync(runsOut).filter((f) => f.endsWith('.json') && f !== 'index.json' && f.includes('-chain196-'));
writeFileSync(resolve(runsOut, 'index.json'), JSON.stringify(index));
console.log(`Mainnet config written: arena ${dep.arena}, ${chips.length} chips, ${index.length} run logs.`);

/**
 * Saves the current bounties from the chain into public/snapshot.json, so the arena can show
 * real numbers at once on a first visit, then swap in a fresh read. Runs before each build.
 * If the chain cannot be reached, the old snapshot is kept and the build goes on.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, http, type Abi } from 'viem';

const cfg = JSON.parse(readFileSync(new URL('../public/config.json', import.meta.url), 'utf8'));
const abi = JSON.parse(readFileSync(new URL('../../solver/src/abi/DecapArena.json', import.meta.url), 'utf8')).abi as Abi;

async function main() {
  if (cfg.network !== 'xlayer') return console.log('snapshot: not mainnet, skipped');
  const c = createPublicClient({ transport: http(cfg.rpc, { timeout: 20_000 }) });
  const read = (functionName: string, args: unknown[] = []) => c.readContract({ address: cfg.arena, abi, functionName, args });
  const n = Number(await read('bountyCount'));
  const list = [];
  for (let i = n; i >= 1; i--) list.push({ ...((await read('getBounty', [BigInt(i)])) as object), id: BigInt(i) });
  const json = JSON.stringify({ at: Date.now(), list }, (_, v) => (typeof v === 'bigint' ? { $n: v.toString() } : v));
  writeFileSync(new URL('../public/snapshot.json', import.meta.url), json);
  console.log(`snapshot: ${n} bounties saved`);
}
main().catch((e) => console.log('snapshot: chain not reachable, kept the old one.', String(e).slice(0, 120)));

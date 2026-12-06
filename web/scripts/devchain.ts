/**
 * Local test chain for developing the web app (NOT mainnet, NOT real data).
 *
 * Starts anvil, deploys the real DecapArena with the mock TapeOut processor (which runs real
 * TAP-02 netlists), posts our fixture chips as bounties, and creates some history with real
 * transactions: the reference bot cracks two chips, a scripted wallet cracks one as "human",
 * one bounty expires (survives), and some hints are revealed.
 *
 * Writes web/public/config.json, chips.json and runs/ (all git-ignored), then keeps anvil running.
 * Uses anvil's public, well-known dev keys. Run: npm run devchain
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeAbiParameters,
  http,
  keccak256,
  parseEther,
  type Abi,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { Arena } from '../../solver/src/arena.js';
import { runBounty } from '../../solver/src/bot.js';
import { runAgent } from '../../solver/src/agent.js';
import { providerFromEnv } from '../../solver/src/llm.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const pub = resolve(here, '../public');
const PORT = 8545;
const URL = `http://127.0.0.1:${PORT}`;
const ANVIL = resolve(process.env.USERPROFILE ?? process.env.HOME ?? '', '.foundry/bin/anvil' + (process.platform === 'win32' ? '.exe' : ''));
// anvil's public dev accounts #0 (defender), #1 (bot), #2 (scripted "human")
const KEYS = {
  defender: '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  bot: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  // anvil dev account #4: the LLM agent's own wallet
  agent: '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a',
  human: '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
} as const satisfies Record<string, Hex>;

const art = (n: string) => JSON.parse(readFileSync(resolve(root, 'solver/test/contracts', `${n}.json`), 'utf8')) as { abi: Abi; bytecode: Hex };
const fixture = (n: string) =>
  JSON.parse(readFileSync(resolve(root, 'contracts/test/fixtures', `${n}.json`), 'utf8')) as {
    netlist: Hex;
    nIn: number;
    nOut: number;
    gateCount: number;
    answerBits: number;
    solution: Hex;
    solutionBits: number[];
    seedCommitment: Hex;
  };

const chain = defineChain({ id: 31337, name: 'Local test chain', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [URL] } } });
const client = createPublicClient({ chain, transport: http(URL) });
const wallet = (k: Hex) => createWalletClient({ account: privateKeyToAccount(k), chain, transport: http(URL) });
const W = { defender: wallet(KEYS.defender), human: wallet(KEYS.human) };

async function deploy(a: { abi: Abi; bytecode: Hex }, args: unknown[] = []): Promise<Address> {
  const hash = await W.defender.deployContract({ abi: a.abi, bytecode: a.bytecode, args });
  return (await client.waitForTransactionReceipt({ hash })).contractAddress!;
}
async function send(w: ReturnType<typeof wallet>, address: Address, abi: Abi, functionName: string, args: unknown[], value = 0n) {
  const { request, result } = await client.simulateContract({ address, abi, functionName, args, value, account: w.account });
  const hash = await w.writeContract(request);
  await client.waitForTransactionReceipt({ hash });
  return result;
}

async function main() {
  if (!existsSync(ANVIL)) throw new Error(`anvil not found at ${ANVIL}`);
  const anvil = spawn(ANVIL, ['--port', String(PORT), '--block-time', '1', '--gas-limit', '210000000', '--silent'], { stdio: 'ignore' });
  process.on('SIGINT', () => {
    anvil.kill();
    process.exit(0);
  });
  for (let i = 0; i < 60; i++) {
    try {
      await client.getBlockNumber();
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  const Factory = art('MockFactory');
  const Proc = art('MockProcessor');
  const ArenaArt = art('DecapArena');
  const factory = await deploy(Factory);
  const proc = await deploy(Proc);
  await send(W.defender, factory, Factory.abi, 'register', [proc, true]);
  const feeTo: Address = '0x000000000000000000000000000000000000fee0';
  const arena = await deploy(ArenaArt, [factory, 500n, feeTo, '0x0000000000000000000000000000000000000000']);
  console.log('arena', arena, 'processor', proc);

  const chips: Record<string, unknown>[] = [];
  const tape = async (name: string, info: Record<string, unknown>) => {
    const f = fixture(name);
    const id = (await send(W.defender, proc, Proc.abi, 'tapeout', [f.netlist, f.nIn, f.nOut])) as bigint;
    chips.push({ processor: proc, circuitId: id.toString(), name, gates: f.gateCount, nIn: f.nIn, nOut: f.nOut, seedCommitment: f.seedCommitment, ...info });
    return { id, f };
  };
  const now = BigInt(Math.floor(Date.now() / 1000));
  const create = async (p: Record<string, unknown>, prize: string) => {
    const base = {
      processor: proc,
      circuitId: 0n,
      mode: 0,
      oracleProcessor: '0x0000000000000000000000000000000000000000',
      oracleId: 0n,
      dataBits: 0,
      keyBits: 0,
      challenges: 0,
      deadline: now + 7n * 86400n,
      evalGasCap: 5_000_000,
      depositNft: false,
      season: 1,
      seedCommitment: ('0x' + '00'.repeat(32)) as Hex,
      hintCommits: [] as Hex[],
      hintInterval: 0,
    };
    return (await send(W.defender, arena, ArenaArt.abi, 'createBounty', [{ ...base, ...p }], parseEther(prize))) as bigint;
  };

  // Chips
  const oracle = await tape('oracle', { family: 'oracle', scheme: 'ALU8 (unlocked reference)' });
  const c8 = await tape('crackme8', { family: 'crackme', scheme: 'Crackme' });
  const c12 = await tape('crackme12', { family: 'crackme', scheme: 'Crackme' });
  const c32 = await tape('crackme32', { family: 'crackme', scheme: 'Crackme' });
  const c32b = await tape('crackme32', { family: 'crackme', scheme: 'Crackme' });
  const rll = await tape('locked16', { family: 'locked', scheme: 'RLL', testbed: true });
  const sar = await tape('sarlock', { family: 'locked', scheme: 'SARLock + RLL', testbed: true });
  const anti = await tape('antisat', { family: 'locked', scheme: 'Anti-SAT (type-0) + RLL', testbed: true });
  const crunchy = await tape('crunchy4', { family: 'crunchy', scheme: 'SPECK32/64, 4 rounds' });

  // Bounties
  const locked = (c: { id: bigint; f: { answerBits: number; seedCommitment: Hex } }, keyBits: number) => ({
    circuitId: c.id,
    mode: 1,
    oracleProcessor: proc,
    oracleId: oracle.id,
    dataBits: 18,
    keyBits,
    challenges: 16,
    seedCommitment: c.f.seedCommitment,
  });
  const b8 = await create({ circuitId: c8.id, seedCommitment: c8.f.seedCommitment }, '0.001');
  const b12 = await create({ circuitId: c12.id, seedCommitment: c12.f.seedCommitment }, '0.002');
  await send(W.defender, proc, Proc.abi, 'approve', [arena, c32.id]);
  // crackme32 with crack-to-own and hint release: one bit per 60 s
  const salts = c32.f.solutionBits.map(() => ('0x' + randomBytes(32).toString('hex')) as Hex);
  const hintCommits = c32.f.solutionBits.map((bit, i) =>
    keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'bytes32' }], [proc, c32.id, BigInt(i), BigInt(bit), salts[i]!])),
  );
  const b32 = await create({ circuitId: c32.id, depositNft: true, seedCommitment: c32.f.seedCommitment, hintCommits, hintInterval: 60 }, '0.005');
  const bRll = await create(locked(rll, 16), '0.003');
  const bSar = await create(locked(sar, 32), '0.003');
  const bAnti = await create(locked(anti, 48), '0.003');
  const bCrunchy = await create({ circuitId: crunchy.id, seedCommitment: crunchy.f.seedCommitment, evalGasCap: 30_000_000 }, '0.01');
  const bShort = await create({ circuitId: c32b.id, seedCommitment: c32b.f.seedCommitment, deadline: (await client.getBlock()).timestamp + 30n }, '0.001');

  // Hints: the defender reveals the first 3 bits of crackme32.
  for (let i = 0; i < 3; i++) await send(W.defender, arena, ArenaArt.abi, 'revealHint', [b32, c32.f.solutionBits[i]!, salts[i]!]);

  // A scripted "human" wallet cracks crackme8 by hand (commit, wait, reveal), test data only.
  const salt = ('0x' + randomBytes(32).toString('hex')) as Hex;
  const human = W.human.account.address;
  const h = keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }, { type: 'bytes32' }, { type: 'address' }], [b8, c8.f.solution, salt, human]));
  await send(W.human, arena, ArenaArt.abi, 'commit', [b8, h]);
  await new Promise((r) => setTimeout(r, 3500));
  await send(W.human, arena, ArenaArt.abi, 'reveal', [b8, c8.f.solution, salt]);

  // The reference bot cracks crackme12 (and finalizes) and the RLL chip.
  const runs = resolve(pub, 'runs');
  mkdirSync(runs, { recursive: true });
  const bot = await Arena.connect(URL, arena, KEYS.bot);
  await bot.declareAgent('decap-solver v0.1.0 (local test run)');
  for (const [id, finalize] of [[b12, true], [bRll, false]] as const) {
    const log = await runBounty(bot, id, { send: true, finalize, withdraw: false, logDir: runs, timeoutSeconds: 120 });
    console.log(`bot on bounty ${id}: ${log.outcome}`);
  }

  // The LLM agent runs only if an LLM key is set (solver/.env or the environment). Without one,
  // nothing is faked: the site simply shows no agent runs.
  const solverEnv = resolve(here, '../../solver/.env');
  if (existsSync(solverEnv)) process.loadEnvFile(solverEnv);
  const provider = providerFromEnv();
  const agent = await Arena.connect(URL, arena, KEYS.agent);
  if (provider) {
    await agent.declareAgent(`decap-agent v0.1.0, LLM agent (${provider.name} ${provider.model}) driving the DECAP SAT solver (local test run)`);
    const log = await runAgent(agent, provider, { send: true, finalize: false, withdraw: false, maxSpendWei: parseEther('0.5'), logDir: runs, crackTimeoutSeconds: 120 });
    console.log(`LLM agent: bounty ${log.bountyId}, ${log.outcome}${log.fallback ? ` (fallback: ${log.fallback})` : ''}`);
  } else console.log('No LLM key set: skipping the LLM agent run.');

  // Let the short bounty expire: jump the chain clock, then anyone may call expire().
  await client.request({ method: 'evm_increaseTime' as never, params: [60] as never });
  await client.request({ method: 'evm_mine' as never, params: [] as never });
  await send(W.defender, arena, ArenaArt.abi, 'expire', [bShort]);

  // Finalize the human's crackme8 win once its claim period is over.
  const b8info = (await client.readContract({ address: arena, abi: ArenaArt.abi, functionName: 'getBounty', args: [b8] })) as { claimEndBlock: bigint };
  while ((await client.getBlockNumber()) <= b8info.claimEndBlock) await new Promise((r) => setTimeout(r, 1000));
  await send(W.human, arena, ArenaArt.abi, 'finalize', [b8]);

  writeFileSync(
    resolve(pub, 'config.json'),
    JSON.stringify(
      {
        network: 'local',
        label: 'Local test chain: test data, not mainnet',
        chainId: 31337,
        rpc: URL,
        arena,
        explorer: null,
        nativeSymbol: 'ETH',
        bots: {
          [bot.solver.toLowerCase()]: { name: 'decap-solver (SAT baseline)', code: 'https://github.com/ (link after publishing)', kind: 'sat-baseline' },
          [agent.solver.toLowerCase()]: { name: 'decap-agent (LLM agent)', code: 'https://github.com/ (link after publishing)', kind: 'llm-agent' },
        },
        testbed: { [bRll.toString()]: 'RLL', [bSar.toString()]: 'SARLock + RLL', [bAnti.toString()]: 'Anti-SAT (type-0) + RLL' },
      },
      null,
      2,
    ),
  );
  writeFileSync(resolve(pub, 'chips.json'), JSON.stringify({ note: 'Chip registry written by scripts/devchain.ts (local test data).', chips }, null, 2));
  // Index of bot run logs, so chip pages can link them.
  const index = readdirSync(runs).filter((f) => f.endsWith('.json') && f !== 'index.json');
  writeFileSync(resolve(runs, 'index.json'), JSON.stringify(index));
  console.log(`\nLocal test chain ready at ${URL}. Bounties: ${[b8, b12, b32, bRll, bSar, bAnti, bCrunchy, bShort].join(', ')}.`);
  console.log('Leave this running and start the site with: npm run dev. Ctrl+C stops the chain.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

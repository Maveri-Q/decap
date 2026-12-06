/**
 * End to end on a local anvil chain: real DecapArena bytecode + the mock TapeOut processor
 * (which runs real TAP-02 netlists). The bot runs its full flow with real transactions.
 * Uses anvil's public, well-known test keys (never real funds). Skips if anvil isn't installed.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  parseEther,
  type Abi,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { Arena, Status } from '../src/arena.js';
import { runBounty } from '../src/bot.js';
import { runAgent } from '../src/agent.js';
import { hintCommit, runHints } from '../src/hints.js';
import { ScriptedProvider, type ToolCall, type LlmTurn } from '../src/llm.js';

const ANVIL = resolve(process.env.USERPROFILE ?? process.env.HOME ?? '', '.foundry/bin/anvil' + (process.platform === 'win32' ? '.exe' : ''));
const PORT = 8611;
const URL = `http://127.0.0.1:${PORT}`;
// anvil's default dev accounts #0 and #1 (public test keys printed by every anvil install)
const DEFENDER_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' as Hex;
const SOLVER_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as Hex;
// anvil's default dev account #2, used as the LLM agent's own wallet
const AGENT_KEY = '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a' as Hex;

/** A fake LLM that calls the given tools in order (one per turn), then finish. Records what it saw. */
function scripted(calls: ToolCall[], seen: unknown[] = [], failAt?: number) {
  return new ScriptedProvider((turn, results): LlmTurn => {
    for (const r of results) seen.push(r.result);
    if (failAt !== undefined && turn === failAt) throw new Error('simulated LLM outage');
    const next = calls[turn];
    if (next) return { text: turn === 0 ? 'Looking at the open bounties.' : '', calls: [next] };
    return { text: '', calls: [{ name: 'finish', args: { summary: 'Scripted run finished.' } }] };
  });
}

const art = (n: string) => JSON.parse(readFileSync(resolve(__dirname, 'contracts', `${n}.json`), 'utf8')) as { abi: Abi; bytecode: Hex };
const fixture = (n: string) =>
  JSON.parse(readFileSync(resolve(__dirname, '../../contracts/test/fixtures', `${n}.json`), 'utf8')) as {
    netlist: Hex;
    nIn: number;
    nOut: number;
    solution: Hex;
  };

const chain = defineChain({ id: 31337, name: 'anvil', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [URL] } } });
const pub = createPublicClient({ chain, transport: http(URL) });
const defender = createWalletClient({ account: privateKeyToAccount(DEFENDER_KEY), chain, transport: http(URL) });

let anvil: ChildProcess | undefined;
let arenaAddr: Address;
let procAddr: Address;
const MockProcessor = art('MockProcessor');
const DecapArena = art('DecapArena');

async function deploy(a: { abi: Abi; bytecode: Hex }, args: unknown[] = []): Promise<Address> {
  const hash = await defender.deployContract({ abi: a.abi, bytecode: a.bytecode, args });
  const r = await pub.waitForTransactionReceipt({ hash });
  return r.contractAddress!;
}
async function write(address: Address, abi: Abi, functionName: string, args: unknown[], value = 0n) {
  const { request, result } = await pub.simulateContract({ address, abi, functionName, args, value, account: defender.account });
  const hash = await defender.writeContract(request);
  await pub.waitForTransactionReceipt({ hash });
  return result;
}
async function tapeout(name: string): Promise<bigint> {
  const f = fixture(name);
  return (await write(procAddr, MockProcessor.abi, 'tapeout', [f.netlist, f.nIn, f.nOut])) as bigint;
}
async function createBounty(p: Record<string, unknown>): Promise<bigint> {
  const base = {
    processor: procAddr,
    circuitId: 0n,
    mode: 0,
    oracleProcessor: '0x0000000000000000000000000000000000000000',
    oracleId: 0n,
    dataBits: 0,
    keyBits: 0,
    challenges: 0,
    deadline: BigInt(Math.floor(Date.now() / 1000) + 86400),
    evalGasCap: 30_000_000,
    depositNft: false,
    season: 1,
    seedCommitment: ('0x' + '11'.repeat(32)) as Hex,
    hintCommits: [],
    hintInterval: 0,
  };
  return (await write(arenaAddr, DecapArena.abi, 'createBounty', [{ ...base, ...p }], parseEther('0.001'))) as bigint;
}

const haveAnvil = existsSync(ANVIL);
const logDir = mkdtempSync(join(tmpdir(), 'decap-runs-'));

describe.skipIf(!haveAnvil)('bot end to end on anvil', () => {
  beforeAll(async () => {
    anvil = spawn(ANVIL, ['--port', String(PORT), '--block-time', '0.25', '--gas-limit', '210000000', '--silent'], { stdio: 'ignore' });
    for (let i = 0; i < 60; i++) {
      try {
        await pub.getBlockNumber();
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    const factory = await deploy(art('MockFactory'));
    procAddr = await deploy(MockProcessor);
    await write(factory, art('MockFactory').abi, 'register', [procAddr, true]);
    const feeTo = '0x000000000000000000000000000000000000fee0';
    arenaAddr = await deploy(DecapArena, [factory, 500n, feeTo, '0x0000000000000000000000000000000000000000']);
  });

  afterAll(() => {
    anvil?.kill();
    rmSync(logDir, { recursive: true, force: true });
  });

  it('dry run cracks without sending anything', async () => {
    const id = await tapeout('crackme12');
    const bounty = await createBounty({ circuitId: id });
    const arena = await Arena.connect(URL, arenaAddr);
    const log = await runBounty(arena, bounty, { send: false, finalize: false, withdraw: false, logDir, quiet: true });
    expect(log.outcome).toBe('dry-run');
    expect(log.answer).toBe(fixture('crackme12').solution);
    expect((await arena.bounty(bounty)).commits).toBe(0);
  });

  it('crack-to-own: cracks a crackme, wins the prize and the chip NFT', async () => {
    const id = await tapeout('crackme32');
    await write(procAddr, MockProcessor.abi, 'approve', [arenaAddr, id]);
    const bounty = await createBounty({ circuitId: id, depositNft: true });
    const arena = await Arena.connect(URL, arenaAddr, SOLVER_KEY);
    await arena.declareAgent('https://github.com/example/decap-solver (test)');
    expect(await arena.labelOf(arena.solver)).toBe(1);

    const log = await runBounty(arena, bounty, { send: true, finalize: true, withdraw: true, logDir, quiet: true });
    expect(log.outcome, JSON.stringify(log.steps)).toBe('cracked');
    expect(log.answer).toBe(fixture('crackme32').solution);
    const b = await arena.bounty(bounty);
    expect(b.status).toBe(Status.CRACKED);
    expect(b.winner).toBe(arena.solver);
    const owner = await pub.readContract({ address: procAddr, abi: MockProcessor.abi, functionName: 'ownerOf', args: [id] });
    expect(owner).toBe(arena.solver);
    expect(await arena.balanceOf(arena.solver)).toBe(0n);
    // prize 0.001 minus the 5% fee was withdrawn to the bot wallet
    expect(log.steps.find((s) => s.step === 'withdraw')?.detail).toBe('withdrew 950000000000000 wei to the bot wallet');
    expect(log.steps.map((s) => s.step)).toEqual(['read', 'crack', 'label', 'commit', 'wait', 'reveal', 'finalize', 'withdraw']);
    expect(log.salt).toMatch(/^0x[0-9a-f]{64}$/);
    expect(existsSync(join(logDir))).toBe(true);
  });

  it('locked chip: SAT attack key passes the on-chain oracle challenges', async () => {
    const oracleId = await tapeout('oracle');
    const lockedId = await tapeout('locked16');
    const bounty = await createBounty({
      circuitId: lockedId,
      mode: 1,
      oracleProcessor: procAddr,
      oracleId,
      dataBits: 18,
      keyBits: 16,
      challenges: 8,
      evalGasCap: 5_000_000,
    });
    const arena = await Arena.connect(URL, arenaAddr, SOLVER_KEY);
    const log = await runBounty(arena, bounty, { send: true, finalize: false, withdraw: false, logDir, quiet: true });
    expect(log.outcome, JSON.stringify(log.steps)).toBe('pending');
    expect(log.steps.find((s) => s.step === 'check')?.detail).toMatch(/passes all 8/);
    expect((await arena.bounty(bounty)).status).toBe(Status.PENDING);
  });

  it('stops on a bounty that is already won', async () => {
    const id = await tapeout('crackme8');
    const bounty = await createBounty({ circuitId: id });
    const arena = await Arena.connect(URL, arenaAddr, SOLVER_KEY);
    await runBounty(arena, bounty, { send: true, finalize: false, withdraw: false, logDir, quiet: true });
    const again = await runBounty(arena, bounty, { send: true, finalize: false, withdraw: false, logDir, quiet: true });
    expect(again.outcome).toBe('stopped');
    expect(again.steps.map((s) => s.step)).toEqual(['read', 'stop']);
  });

  it('gives up on a hard chip after the time limit and sends nothing', async () => {
    const id = await tapeout('crunchy4');
    const bounty = await createBounty({ circuitId: id });
    const arena = await Arena.connect(URL, arenaAddr, SOLVER_KEY);
    const log = await runBounty(arena, bounty, { send: true, finalize: false, withdraw: false, logDir, quiet: true, timeoutSeconds: 1 });
    expect(log.outcome).toBe('no-answer');
    expect(log.steps.at(-1)?.detail).toMatch(/time limit/);
    expect((await arena.bounty(bounty)).commits).toBe(0);
  });

  for (const [name, keyBits] of [['sarlock', 32], ['antisat', 48]] as const) {
    it(`testbed ${name}: approximate key passes all 16 on-chain challenges`, async () => {
      const oracleId = await tapeout('oracle');
      const lockedId = await tapeout(name);
      const bounty = await createBounty({
        circuitId: lockedId,
        mode: 1,
        oracleProcessor: procAddr,
        oracleId,
        dataBits: 18,
        keyBits,
        challenges: 16,
        evalGasCap: 5_000_000,
      });
      const arena = await Arena.connect(URL, arenaAddr, SOLVER_KEY);
      const log = await runBounty(arena, bounty, { send: true, finalize: false, withdraw: false, logDir, quiet: true });
      expect(log.outcome, JSON.stringify(log.steps)).toBe('pending');
      expect(log.exact).toBe(false);
      expect(log.steps.find((s) => s.step === 'check')?.detail).toMatch(/passes all 16/);
    });
  }

  it('hint bot: releases due hints from a non-defender wallet, and refuses wrong secrets', async () => {
    const id = await tapeout('crackme32');
    const f = JSON.parse(readFileSync(resolve(__dirname, '../../contracts/test/fixtures/crackme32.json'), 'utf8')) as { solutionBits: number[] };
    const salts = f.solutionBits.map((_, i) => ('0x' + (i + 1).toString(16).padStart(64, '0')) as Hex);
    const hintCommits = f.solutionBits.map((bit, i) => hintCommit(procAddr, id, i, bit, salts[i]!));
    const bounty = await createBounty({ circuitId: id, hintCommits, hintInterval: 60 });
    await pub.request({ method: 'evm_increaseTime' as never, params: [125] as never });
    await pub.request({ method: 'evm_mine' as never, params: [] as never });
    const arena = await Arena.connect(URL, arenaAddr, AGENT_KEY);
    const quiet = () => undefined;
    const n = await runHints(arena, bounty, { solutionBits: f.solutionBits, hintSalts: salts }, { send: true, max: 2, log: quiet });
    expect(n).toBe(2);
    const b = await arena.bounty(bounty);
    expect(b.hintsRevealed).toBe(2);
    expect(b.hintsLate).toBe(false);
    expect(Number(b.revealedBits & 3n)).toBe(f.solutionBits[0]! | (f.solutionBits[1]! << 1));
    const wrong = salts.map((s, i) => (i === 2 ? (('0x' + 'ab'.repeat(32)) as Hex) : s));
    await pub.request({ method: 'evm_increaseTime' as never, params: [60] as never });
    await pub.request({ method: 'evm_mine' as never, params: [] as never });
    await expect(runHints(arena, bounty, { solutionBits: f.solutionBits, hintSalts: wrong }, { send: true, log: quiet })).rejects.toThrow(/does not match/);
  });

  describe('LLM agent mode (scripted fake LLM, real chain)', () => {
    const agentRun = (provider: ScriptedProvider | null, bountyId: bigint, extra: Partial<Parameters<typeof runAgent>[2]> = {}) =>
      Arena.connect(URL, arenaAddr, AGENT_KEY).then((arena) =>
        runAgent(arena, provider, { send: true, finalize: true, withdraw: true, maxSpendWei: parseEther('1'), bountyId, logDir, quiet: true, ...extra }),
      );

    it('drives the full flow through tools and wins; the LLM never sees the answer or salt', async () => {
      const id = await tapeout('crackme12');
      const bounty = await createBounty({ circuitId: id });
      const B = { id: Number(bounty) };
      const seen: unknown[] = [];
      const log = await agentRun(
        scripted(
          [
            { name: 'list_open_bounties', args: {} },
            { name: 'read_bounty', args: B },
            { name: 'estimate_cost', args: B },
            { name: 'sat_crack', args: B },
            { name: 'check_answer', args: B },
            { name: 'commit', args: B },
            { name: 'reveal', args: B },
            { name: 'finalize', args: B },
            { name: 'withdraw', args: {} },
          ],
          seen,
        ),
        bounty,
      );
      expect(log.outcome, JSON.stringify(log.steps)).toBe('cracked');
      expect(log.bot).toBe('decap-agent');
      expect(log.llm).toEqual({ provider: 'scripted', model: 'test-script' });
      expect(log.fallback).toBeUndefined();
      expect(log.explanation?.text).toBe('Scripted run finished.');
      expect(log.decisions?.filter((d) => d.tool).map((d) => d.tool)).toEqual([
        'list_open_bounties', 'read_bounty', 'estimate_cost', 'sat_crack', 'check_answer', 'commit', 'reveal', 'finalize', 'withdraw', 'finish',
      ]);
      expect(BigInt(log.spentWei!)).toBeGreaterThan(0n);
      const everything = JSON.stringify(seen).toLowerCase();
      expect(everything).not.toContain(fixture('crackme12').solution.slice(2).toLowerCase());
      expect(everything).not.toContain(log.salt!.slice(2));
      expect((await (await Arena.connect(URL, arenaAddr)).bounty(bounty)).status).toBe(Status.CRACKED);
    });

    it('refuses to commit an unchecked answer, another bounty, or over the spending cap', async () => {
      const id = await tapeout('crackme8');
      const bounty = await createBounty({ circuitId: id });
      const other = await createBounty({ circuitId: await tapeout('crackme8') });
      const B = { id: Number(bounty) };
      const seen: unknown[] = [];
      const log = await agentRun(
        scripted(
          [
            { name: 'sat_crack', args: B },
            { name: 'commit', args: B },
            { name: 'sat_crack', args: { id: Number(other) } },
            { name: 'check_answer', args: B },
            { name: 'commit', args: B },
          ],
          seen,
        ),
        bounty,
        { maxSpendWei: 1n },
      );
      const errors = seen.map((r) => (r as { error?: string }).error);
      expect(errors[1]).toMatch(/not checked/);
      expect(errors[2]).toMatch(/only attack bounty/);
      expect(errors[4]).toMatch(/spending cap/);
      expect(log.spentWei).toBe('0');
      expect(log.outcome).toBe('stopped');
      expect((await (await Arena.connect(URL, arenaAddr)).bounty(bounty)).commits).toBe(0);
    });

    it('dry run: the agent can crack, but commit is refused', async () => {
      const id = await tapeout('crackme8');
      const bounty = await createBounty({ circuitId: id });
      const B = { id: Number(bounty) };
      const log = await agentRun(
        scripted([{ name: 'sat_crack', args: B }, { name: 'check_answer', args: B }, { name: 'commit', args: B }]),
        bounty,
        { send: false },
      );
      expect(log.outcome).toBe('dry-run');
      expect((await (await Arena.connect(URL, arenaAddr)).bounty(bounty)).commits).toBe(0);
    });

    it('if the LLM fails mid-run, the fixed-rule bot takes over and wins', async () => {
      const id = await tapeout('crackme12');
      const bounty = await createBounty({ circuitId: id });
      const log = await agentRun(scripted([{ name: 'read_bounty', args: { id: Number(bounty) } }], [], 1), bounty);
      expect(log.fallback).toMatch(/simulated LLM outage/);
      expect(log.outcome).toBe('cracked');
      expect(log.steps.some((s) => s.step === 'fallback' && /fixed-rule bot ran bounty/.test(s.detail))).toBe(true);
    });

    it('if the LLM fails after a commit, code reveals it with the saved salt', async () => {
      const oracleId = await tapeout('oracle');
      const lockedId = await tapeout('locked16');
      const bounty = await createBounty({ circuitId: lockedId, mode: 1, oracleProcessor: procAddr, oracleId, dataBits: 18, keyBits: 16, challenges: 8, evalGasCap: 5_000_000 });
      const B = { id: Number(bounty) };
      const log = await agentRun(
        scripted([{ name: 'sat_attack', args: B }, { name: 'check_answer', args: B }, { name: 'commit', args: B }], [], 3),
        bounty,
        { finalize: false, withdraw: false },
      );
      expect(log.fallback).toMatch(/outage/);
      expect(log.outcome, JSON.stringify(log.steps)).toBe('pending');
      expect(log.steps.find((s) => s.step === 'check' && /challenge/.test(s.detail))?.detail).toMatch(/passes all 8/);
    });

    it('with no LLM key, the fixed-rule bot runs and the log says so', async () => {
      const id = await tapeout('crackme8');
      const bounty = await createBounty({ circuitId: id });
      const log = await agentRun(null, bounty, { finalize: false, withdraw: false });
      expect(log.fallback).toMatch(/no LLM key/);
      expect(log.outcome).toBe('pending');
      expect(log.explanation?.text).toMatch(/did not run.*fixed-rule bot ran bounty/);
    });
  });
});

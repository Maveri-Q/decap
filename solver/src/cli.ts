/**
 * DECAP solver bot CLI.
 *
 *   npm run bot -- solve <bountyId>                 crack only, send nothing (dry run)
 *   npm run bot -- run <bountyId> --send            crack, commit, reveal, finalize, withdraw
 *   npm run bot -- declare "<link to code/logs>" --send   label this wallet AI_DECLARED
 *   npm run bot -- agent [--bounty <id>] [--send]   LLM agent mode: the LLM picks the bounty and drives the tools
 *   npm run bot -- hints <bountyId> --secrets <chip.json> [--send] [--once]   release hint bits on schedule (HINT_PRIVATE_KEY)
 *
 * Agent mode uses its OWN wallet (AGENT_PRIVATE_KEY), so the leaderboard shows "LLM agent" and
 * "SAT baseline" separately. Add --agent to "declare" to label the agent wallet.
 *
 * Settings come from solver/.env (see .env.example): RPC_URL, ARENA_ADDRESS,
 * SOLVER_PRIVATE_KEY (only for --send), LLM_API_KEY (optional), AGENT_PRIVATE_KEY (agent mode).
 * On X Layer mainnet (chain 196), sending also needs --mainnet, as a deliberate second switch.
 */
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Address, Hex } from 'viem';
import { Arena, Status } from './arena.js';
import { runBounty } from './bot.js';
import { runAgent } from './agent.js';
import { providerFromEnv } from './llm.js';
import { loadHintSecrets, runHints } from './hints.js';
import { parseEther } from 'viem';

const here = dirname(fileURLToPath(import.meta.url));
const envFile = resolve(here, '../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (put it in solver/.env)`);
  return v;
}

async function main() {
  const [cmd, arg, ...rest] = process.argv.slice(2);
  const flags = new Set(rest.concat(arg?.startsWith('--') ? [arg] : []));
  const send = flags.has('--send');
  const rpc = process.env.RPC_URL || 'https://rpc.xlayer.tech';
  const arenaAddr = need('ARENA_ADDRESS') as Address;
  const agentWallet = cmd === 'agent' || flags.has('--agent');
  const keyName = cmd === 'hints' ? 'HINT_PRIVATE_KEY' : agentWallet ? 'AGENT_PRIVATE_KEY' : 'SOLVER_PRIVATE_KEY';
  const key = send ? (need(keyName) as Hex) : undefined;
  const arena = await Arena.connect(rpc, arenaAddr, key);
  if (send && arena.chain.id === 196 && !flags.has('--mainnet')) {
    throw new Error('this is X Layer mainnet: add --mainnet to confirm you want to send real transactions');
  }

  if (cmd === 'solve' || cmd === 'run') {
    if (!arg || arg.startsWith('--')) throw new Error('give a bounty id');
    const log = await runBounty(arena, BigInt(arg), {
      send: cmd === 'run' && send,
      finalize: !flags.has('--no-finalize'),
      withdraw: !flags.has('--no-withdraw'),
      timeoutSeconds: Number(process.env.CRACK_TIMEOUT_SECONDS || 600),
    });
    console.log(`\nOutcome: ${log.outcome}`);
    console.log(log.explanation?.text ?? '');
    process.exitCode = log.outcome === 'error' ? 1 : 0;
    return;
  }
  if (cmd === 'agent') {
    const args = process.argv.slice(3);
    const bi = args.indexOf('--bounty');
    const bountyId = bi >= 0 ? BigInt(args[bi + 1] ?? 'x') : undefined;
    const provider = providerFromEnv();
    if (!provider) console.log('No LLM key set (LLM_API_KEY): the fixed-rule bot will run instead, and the log will say so.');
    const log = await runAgent(arena, provider, {
      send,
      finalize: !flags.has('--no-finalize'),
      withdraw: !flags.has('--no-withdraw'),
      maxSpendWei: parseEther(process.env.AGENT_MAX_SPEND || '0.02'),
      maxToolCalls: Number(process.env.AGENT_MAX_TOOL_CALLS || 30),
      timeoutSeconds: Number(process.env.AGENT_TIMEOUT_SECONDS || 1800),
      crackTimeoutSeconds: Number(process.env.CRACK_TIMEOUT_SECONDS || 600),
      bountyId,
    });
    console.log(`
Outcome: ${log.outcome}${log.fallback ? ` (fallback: ${log.fallback})` : ''}`);
    console.log(log.explanation?.text ?? '');
    process.exitCode = log.outcome === 'error' ? 1 : 0;
    return;
  }
  if (cmd === 'hints') {
    if (!arg || arg.startsWith('--')) throw new Error('give a bounty id');
    const args = process.argv.slice(3);
    const si = args.indexOf('--secrets');
    if (si < 0 || !args[si + 1]) throw new Error('give the chip secrets file: --secrets ../secrets/mainnet/<chip>.json');
    // --once: for a timer. Sends what is due, waits at most 15 min (or --max-wait <seconds>), then exits.
    const mi = args.indexOf('--max-wait');
    const maxWaitSeconds = mi >= 0 ? Number(args[mi + 1]) : flags.has('--once') ? 900 : undefined;
    if (maxWaitSeconds !== undefined && !(maxWaitSeconds >= 0)) throw new Error('--max-wait needs a number of seconds');
    const n = await runHints(arena, BigInt(arg), loadHintSecrets(args[si + 1]!), { send, maxWaitSeconds });
    console.log(`Released ${n} hints.`);
    return;
  }
  if (cmd === 'status') {
    // One line of JSON, for scripts (the GitHub hint job reads it).
    if (!arg || arg.startsWith('--')) throw new Error('give a bounty id');
    const b = await arena.bounty(BigInt(arg));
    console.log(JSON.stringify({ status: Status[b.status], hintsRevealed: b.hintsRevealed, hintCount: b.hintCount, hintsLate: b.hintsLate }));
    return;
  }
  if (cmd === 'declare') {
    if (!arg || arg.startsWith('--')) throw new Error('give a link to the bot\'s public code or logs');
    if (!send) {
      console.log(`Dry run: would call declareAgent("${arg}") from ${arena.account?.address ?? '(no key)'}. Add --send.`);
      return;
    }
    const r = await arena.declareAgent(arg);
    console.log(`Declared as AI agent. tx ${r.hash}`);
    return;
  }
  console.log('Commands: solve <id> | run <id> --send [--mainnet] [--no-finalize] [--no-withdraw] | agent [--bounty <id>] [--send] [--mainnet] | hints <id> --secrets <file> [--send] [--mainnet] [--once | --max-wait <s>] | status <id> | declare "<link>" --send [--agent]');
}

main().catch((e) => {
  console.error(String(e instanceof Error ? e.message : e));
  process.exitCode = 1;
});

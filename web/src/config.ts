/** Runtime config: which network and arena to read. Loaded from config.json next to the page. */
import type { Address } from 'viem';

export interface Config {
  network: 'local' | 'xlayer';
  /** Shown in a banner when not mainnet. */
  label: string;
  chainId: number;
  rpc: string;
  arena: Address;
  /** Block explorer base, e.g. https://www.oklink.com/x-layer. Null on the local chain. */
  explorer: string | null;
  nativeSymbol: string;
  /** Known bots: address (lowercase) -> name and code link. */
  bots: Record<string, { name: string; code: string; kind?: 'llm-agent' | 'sat-baseline' }>;
  /** Testbed bounties: bounty id -> scheme name. */
  testbed: Record<string, string>;
}

export interface ChipInfo {
  processor: Address;
  circuitId: string;
  name: string;
  family: 'crackme' | 'locked' | 'oracle' | 'crunchy';
  scheme: string;
  gates: number;
  nIn: number;
  nOut: number;
  seedCommitment: string;
  testbed?: boolean;
}

let cfg: Config | undefined;
let chips: ChipInfo[] = [];

export async function loadConfig(): Promise<Config> {
  if (cfg) return cfg;
  const res = await fetch('./config.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('config.json is missing. Run "npm run devchain" (local) or add the mainnet config.');
  cfg = (await res.json()) as Config;
  try {
    const c = await fetch('./chips.json', { cache: 'no-store' });
    if (c.ok) chips = ((await c.json()) as { chips: ChipInfo[] }).chips;
  } catch {
    chips = [];
  }
  return cfg;
}

export function config(): Config {
  if (!cfg) throw new Error('config not loaded');
  return cfg;
}

/** The registry entry for a chip, if DECAP posted it. Other teams' chips have none. */
export function chipInfo(processor: string, circuitId: bigint): ChipInfo | undefined {
  return chips.find((c) => c.processor.toLowerCase() === processor.toLowerCase() && BigInt(c.circuitId) === circuitId);
}

export function txUrl(hash: string): string | null {
  const e = config().explorer;
  return e ? `${e}/tx/${hash}` : null;
}

export function addressUrl(a: string): string | null {
  const e = config().explorer;
  return e ? `${e}/address/${a}` : null;
}

/**
 * The winner's label for display. Our own bots are always shown as AI, even if their wallet had
 * not declared itself on chain before the win (then the chain says "Human", and we say so).
 */
export function winnerTag(winner: string, label: number, labels: readonly string[]): string {
  const bot = config().bots[winner.toLowerCase()];
  if (bot && label === 0) {
    const who = bot.kind === 'llm-agent' ? 'Our LLM agent' : bot.kind === 'sat-baseline' ? 'Our SAT bot' : bot.name;
    return `${who} (AI). Shown as Human on chain, because it won before signing up as a bot.`;
  }
  return labels[label] ?? '';
}

/** True if an AI won: a declared or verified AI label, or one of our own bots. */
export function wonByAi(winner: string, label: number): boolean {
  return label > 0 || !!config().bots[winner.toLowerCase()];
}

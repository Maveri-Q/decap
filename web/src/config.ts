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

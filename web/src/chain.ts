/** Read-only chain access for the site. Everything shown comes from contract state. */
import { createPublicClient, defineChain, http, type Abi, type Address, type Hex, type PublicClient } from 'viem';
import arenaJson from '../../solver/src/abi/DecapArena.json';
import { config } from './config';

export const ARENA_ABI = arenaJson.abi as Abi;

export const PROCESSOR_ABI = [
  { type: 'function', name: 'eval', stateMutability: 'view', inputs: [{ type: 'uint256' }, { type: 'bytes' }], outputs: [{ type: 'bytes' }] },
  { type: 'function', name: 'circuitInfo', stateMutability: 'view', inputs: [{ type: 'uint256' }], outputs: [{ type: 'uint32' }, { type: 'uint32' }, { type: 'uint32' }, { type: 'uint32' }] },
  { type: 'function', name: 'netlist', stateMutability: 'view', inputs: [{ type: 'uint256' }], outputs: [{ type: 'bytes' }] },
  { type: 'function', name: 'ownerOf', stateMutability: 'view', inputs: [{ type: 'uint256' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [] },
] as const satisfies Abi;

export enum Mode {
  OUTPUT_ONE = 0,
  MATCH_ORACLE = 1,
}
export enum Status {
  NONE = 0,
  OPEN = 1,
  PENDING = 2,
  CRACKED = 3,
  SURVIVED = 4,
}
export const LABELS = ['Human', 'AI (declared)', 'AI (verified)'] as const;

export interface Bounty {
  id: bigint;
  sponsor: Address;
  status: Status;
  mode: Mode;
  nftDeposited: boolean;
  processor: Address;
  circuitId: bigint;
  oracleProcessor: Address;
  oracleId: bigint;
  dataBits: number;
  answerBits: number;
  challenges: number;
  evalGasCap: number;
  season: number;
  start: bigint;
  deadline: bigint;
  activationBlock: bigint;
  prize: bigint;
  seedCommitment: Hex;
  hintInterval: number;
  hintCount: number;
  hintsRevealed: number;
  hintsLate: boolean;
  revealedBits: bigint;
  commits: number;
  wrongReveals: number;
  labelCommits: readonly number[];
  winner: Address;
  winnerCommitBlock: bigint;
  claimEndBlock: bigint;
  winnerLabel: number;
}

export interface BountyRecord {
  bountyId: bigint;
  cracked: boolean;
  winner: Address;
  winnerLabel: number;
  blocksToSolve: bigint;
  start: bigint;
  end: bigint;
  prize: bigint;
  commits: number;
  wrongReveals: number;
  labelCommits: readonly number[];
  answerBits: number;
  hiddenBits: number;
  hintsStopped: boolean;
  hintMismatch: boolean;
}

let client: PublicClient | undefined;

export function pub(): PublicClient {
  if (!client) {
    const c = config();
    const chain = defineChain({
      id: c.chainId,
      name: c.network === 'xlayer' ? 'X Layer' : 'Local test chain',
      nativeCurrency: { name: c.nativeSymbol, symbol: c.nativeSymbol, decimals: 18 },
      rpcUrls: { default: { http: [c.rpc] } },
      contracts: c.network === 'xlayer' ? { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } } : undefined,
    });
    client = createPublicClient({ chain, transport: http(c.rpc, { retryCount: 3 }), batch: { multicall: c.network === 'xlayer' } }) as PublicClient;
  }
  return client;
}

const read = <T>(functionName: string, args: unknown[] = []) =>
  pub().readContract({ address: config().arena, abi: ARENA_ABI, functionName, args }) as Promise<T>;

export const bountyCount = () => read<bigint>('bountyCount');
export const getBounty = async (id: bigint): Promise<Bounty> => ({ ...(await read<Omit<Bounty, 'id'>>('getBounty', [id])), id });
export const getRecord = (id: bigint) => read<BountyRecord>('getRecord', [id]);
export const certificationOf = (processor: Address, circuitId: bigint) => read<BountyRecord>('certificationOf', [processor, circuitId]);
export const labelOf = (a: Address) => read<number>('labelOf', [a]);
export const agentInfo = (a: Address) => read<string>('agentInfo', [a]);
export const winsOf = (a: Address) => read<number>('wins', [a]);
export const balanceOf = (a: Address) => read<bigint>('balances', [a]);
export const defenderStats = async (a: Address) => {
  const [posted, cracked, survived] = await read<readonly [number, number, number]>('defenderStats', [a]);
  return { posted, cracked, survived };
};
export const challengeInputs = (id: bigint, commitBlock: bigint, solver: Address) =>
  read<readonly bigint[]>('challengeInputs', [id, commitBlock, solver]);
export const commitOf = async (id: bigint, who: Address) => {
  const [hash, blockNumber, seq, label] = await read<readonly [Hex, bigint, bigint, number]>('commits', [id, who]);
  return { hash, blockNumber, seq, label };
};

/** All bounties, newest first. Each fresh read is also saved, so the next visit can show it at once. */
export async function allBounties(known = 0): Promise<Bounty[]> {
  // Ask for the count and the bounties we expect in the same trip (one multicall), then fetch any extra.
  const guess = Math.max(known, cachedBounties()?.list.length ?? 0) + 2;
  const early = Array.from({ length: guess }, (_, i) => getBounty(BigInt(i + 1)).catch(() => null));
  const n = Number(await bountyCount());
  const got = (await Promise.all(early)).slice(0, n);
  const rest = await Promise.all(Array.from({ length: Math.max(0, n - got.length) }, (_, i) => getBounty(BigInt(got.length + i + 1))));
  const list = [...got.map((b, i) => b ?? getBounty(BigInt(i + 1))), ...rest];
  const all = (await Promise.all(list)).reverse();
  return save(all);
}

function save(list: Bounty[]): Bounty[] {
  try {
    localStorage.setItem(cacheKey(), JSON.stringify({ at: Date.now(), list }, (_, v) => (typeof v === 'bigint' ? { $n: v.toString() } : v)));
  } catch {
    /* Storage full or blocked: no cache, nothing else changes. */
  }
  return list;
}

/** The reading that ships with the site (made at build time), for a first visit with no saved reading. */
export async function snapshotBounties(): Promise<{ at: number; list: Bounty[] } | null> {
  try {
    const r = await fetch('./snapshot.json', { cache: 'no-store' });
    if (!r.ok) return null;
    return JSON.parse(await r.text(), (_, v) => (v && typeof v === 'object' && '$n' in v ? BigInt(v.$n) : v));
  } catch {
    return null;
  }
}

const cacheKey = () => `decap:bounties:${config().chainId}:${config().arena.toLowerCase()}`;

/** The last chain reading saved in this browser, if any. Shown only until the fresh read arrives. */
export function cachedBounties(): { at: number; list: Bounty[] } | null {
  try {
    const raw = localStorage.getItem(cacheKey());
    if (!raw) return null;
    return JSON.parse(raw, (_, v) => (v && typeof v === 'object' && '$n' in v ? BigInt(v.$n) : v));
  } catch {
    return null;
  }
}

/** A short fingerprint of a bounty list, to tell whether a fresh read changed anything. */
export const bountiesKey = (list: Bounty[]) => JSON.stringify(list, (_, v) => (typeof v === 'bigint' ? v.toString() : v));

export const evalCircuit = (processor: Address, id: bigint, input: Hex) =>
  pub().readContract({ address: processor, abi: PROCESSOR_ABI, functionName: 'eval', args: [id, input] }) as Promise<Hex>;
export const circuitInfo = async (processor: Address, id: bigint) => {
  const [nIn, nOut, nState, gates] = (await pub().readContract({ address: processor, abi: PROCESSOR_ABI, functionName: 'circuitInfo', args: [id] })) as readonly [number, number, number, number];
  return { nIn, nOut, nState, gates };
};
export const netlistOf = (processor: Address, id: bigint) =>
  pub().readContract({ address: processor, abi: PROCESSOR_ABI, functionName: 'netlist', args: [id] }) as Promise<Hex>;
export const ownerOf = (processor: Address, id: bigint) =>
  pub().readContract({ address: processor, abi: PROCESSOR_ABI, functionName: 'ownerOf', args: [id] }) as Promise<Address>;

export const winningAnswer = (id: bigint) => read<Hex>('winningAnswer', [id]);
export const nftOwed = (id: bigint) => read<Address>('nftOwed', [id]);
export const blockNumber = () => pub().getBlockNumber();
export const ZERO = '0x0000000000000000000000000000000000000000' as Address;
export const hintsStopped = (id: bigint) => read<boolean>('hintsStopped', [id]);

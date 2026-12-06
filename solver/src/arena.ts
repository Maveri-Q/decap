/**
 * DecapArena access for the bot (viem). Reads need only an RPC URL;
 * writes need the bot's own key, which comes from .env and never leaves this process.
 */
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeAbiParameters,
  http,
  keccak256,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
  type Account,
  type Chain,
  type Abi,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import arenaJson from './abi/DecapArena.json' with { type: 'json' };

export const ARENA_ABI = arenaJson.abi as Abi;
const EVAL_ABI = [
  { type: 'function', name: 'eval', stateMutability: 'view', inputs: [{ type: 'uint256' }, { type: 'bytes' }], outputs: [{ type: 'bytes' }] },
] as const;

/** A transaction was not sent because it would break the spending cap. */
export class SpendCapError extends Error {}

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
export const LABELS = ['HUMAN', 'AI_DECLARED', 'AI_VERIFIED'] as const;

export interface Bounty {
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
  hintCount: number;
  hintInterval: number;
  hintsLate: boolean;
  hintsRevealed: number;
  revealedBits: bigint;
  commits: number;
  winner: Address;
  claimEndBlock: bigint;
}

export class Arena {
  readonly pub: PublicClient;
  private wallet?: WalletClient;
  readonly account?: Account;

  private constructor(
    readonly rpcUrl: string,
    readonly address: Address,
    readonly chain: Chain,
    privateKey?: Hex,
  ) {
    this.pub = createPublicClient({ chain, transport: http(rpcUrl, { retryCount: 4 }) }) as PublicClient;
    if (privateKey) {
      this.account = privateKeyToAccount(privateKey);
      this.wallet = createWalletClient({ account: this.account, chain, transport: http(rpcUrl, { retryCount: 4 }) });
    }
  }

  static async connect(rpcUrl: string, address: Address, privateKey?: Hex): Promise<Arena> {
    const probe = createPublicClient({ transport: http(rpcUrl, { retryCount: 4 }) });
    const id = await probe.getChainId();
    const chain = defineChain({
      id,
      name: id === 196 ? 'X Layer' : `chain ${id}`,
      nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
      rpcUrls: { default: { http: [rpcUrl] } },
    });
    const code = await probe.getCode({ address });
    if (!code || code === '0x') throw new Error(`no contract at ${address} on chain ${id}`);
    return new Arena(rpcUrl, address, chain, privateKey);
  }

  get solver(): Address {
    if (!this.account) throw new Error('no key: set SOLVER_PRIVATE_KEY in solver/.env to send transactions');
    return this.account.address;
  }

  private read<T>(functionName: string, args: unknown[] = []): Promise<T> {
    return this.pub.readContract({ address: this.address, abi: ARENA_ABI, functionName, args }) as Promise<T>;
  }

  async bounty(id: bigint): Promise<Bounty> {
    const b = await this.read<Bounty & { mode: number; status: number }>('getBounty', [id]);
    if (b.status === Status.NONE) throw new Error(`bounty ${id} does not exist`);
    return b;
  }

  /** Hint bits revealed so far: index -> bit. Hints are revealed in order 0, 1, 2, ... */
  knownBits(b: Bounty): Map<number, number> {
    const m = new Map<number, number>();
    for (let i = 0; i < b.hintsRevealed; i++) m.set(i, Number((b.revealedBits >> BigInt(i)) & 1n));
    return m;
  }

  labelOf(who: Address): Promise<number> {
    return this.read<number>('labelOf', [who]);
  }

  challengeInputs(id: bigint, commitBlock: bigint, solver: Address): Promise<bigint[]> {
    return this.read<bigint[]>('challengeInputs', [id, commitBlock, solver]);
  }

  balanceOf(who: Address): Promise<bigint> {
    return this.read<bigint>('balances', [who]);
  }

  blockNumber(): Promise<bigint> {
    return this.pub.getBlockNumber({ cacheTime: 0 });
  }

  /** Waits until the chain reaches `target` (X Layer makes about one block per second). */
  async waitForBlock(target: bigint, onTick?: (n: bigint) => void): Promise<bigint> {
    for (;;) {
      const n = await this.blockNumber();
      onTick?.(n);
      if (n >= target) return n;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  /**
   * Simulates, then sends. With `maxCostWei`, the gas estimate times the gas price must fit, or
   * nothing is sent (SpendCapError). The receipt's real cost is returned as `costWei`.
   */
  private async send(functionName: string, args: unknown[], maxCostWei?: bigint) {
    if (!this.wallet || !this.account) throw new Error('no key');
    const { request } = await this.pub.simulateContract({
      address: this.address,
      abi: ARENA_ABI,
      functionName,
      args,
      account: this.account,
    });
    if (maxCostWei !== undefined) {
      const [gas, price] = await Promise.all([
        this.pub.estimateContractGas({ address: this.address, abi: ARENA_ABI, functionName, args, account: this.account }),
        this.pub.getGasPrice(),
      ]);
      // 20% margin: the estimate is not the final cost.
      const est = (gas * price * 12n) / 10n;
      if (est > maxCostWei) throw new SpendCapError(`${functionName} would cost about ${est} wei, over the ${maxCostWei} wei left in the spending cap`);
    }
    const hash = await this.wallet.writeContract(request as Parameters<WalletClient['writeContract']>[0]);
    const receipt = await this.pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (receipt.status !== 'success') throw new Error(`${functionName} reverted: ${hash}`);
    return { hash, block: receipt.blockNumber, gasUsed: receipt.gasUsed, costWei: receipt.gasUsed * receipt.effectiveGasPrice };
  }

  commit(id: bigint, hash: Hex, maxCostWei?: bigint) {
    return this.send('commit', [id, hash], maxCostWei);
  }
  reveal(id: bigint, answer: Hex, salt: Hex, maxCostWei?: bigint) {
    return this.send('reveal', [id, answer, salt], maxCostWei);
  }
  finalize(id: bigint, maxCostWei?: bigint) {
    return this.send('finalize', [id], maxCostWei);
  }
  withdraw(maxCostWei?: bigint) {
    return this.send('withdraw', [], maxCostWei);
  }

  bountyCount(): Promise<bigint> {
    return this.read<bigint>('bountyCount');
  }

  feeBps(): Promise<number> {
    return this.read<number>('feeBps');
  }

  /** Runs a chip on-chain as a free read (eth_call). */
  evalChip(processor: Address, circuitId: bigint, input: Hex): Promise<Hex> {
    return this.pub.readContract({ address: processor, abi: EVAL_ABI, functionName: 'eval', args: [circuitId, input] }) as Promise<Hex>;
  }
  revealHint(id: bigint, bit: number, salt: Hex) {
    return this.send('revealHint', [id, bit, salt]);
  }
  declareAgent(info: string) {
    return this.send('declareAgent', [info]);
  }
}

/** The arena's commit hash: keccak256(abi.encode(bountyId, answer, salt, solver)). */
export function commitHash(bountyId: bigint, answer: Hex, salt: Hex, solver: Address): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'bytes' }, { type: 'bytes32' }, { type: 'address' }],
      [bountyId, answer, salt, solver],
    ),
  );
}

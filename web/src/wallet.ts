/**
 * Browser wallet (OKX Wallet or any EIP-1193 wallet). The site never sees a private key:
 * the wallet asks the user to approve every transaction.
 */
import { createWalletClient, custom, type Address, type Hash, type WalletClient, type Abi, numberToHex } from 'viem';
import { config } from './config';
import { pub } from './chain';
import { h, shortAddr } from './ui';

interface Eip1193 {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, cb: (...a: unknown[]) => void): void;
}

declare global {
  interface Window {
    ethereum?: Eip1193;
    okxwallet?: Eip1193;
  }
}

let account: Address | undefined;
let wallet: WalletClient | undefined;
const listeners = new Set<() => void>();

export const currentAccount = () => account;
export const onAccountChange = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};
const notify = () => listeners.forEach((cb) => cb());

function provider(): Eip1193 | undefined {
  return window.okxwallet ?? window.ethereum;
}

async function ensureChain(p: Eip1193): Promise<void> {
  const c = config();
  const want = numberToHex(c.chainId);
  const have = (await p.request({ method: 'eth_chainId' })) as string;
  if (have.toLowerCase() === want) return;
  try {
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: want }] });
  } catch (e) {
    if ((e as { code?: number }).code !== 4902) throw e;
    await p.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId: want,
          chainName: c.network === 'xlayer' ? 'X Layer' : 'Local test chain',
          nativeCurrency: { name: c.nativeSymbol, symbol: c.nativeSymbol, decimals: 18 },
          rpcUrls: [c.rpc],
          blockExplorerUrls: c.explorer ? [c.explorer] : undefined,
        },
      ],
    });
  }
}

export async function connect(): Promise<Address> {
  const p = provider();
  if (!p) throw new Error('No wallet found. Install OKX Wallet (or another browser wallet) and reload.');
  const accs = (await p.request({ method: 'eth_requestAccounts' })) as Address[];
  if (!accs[0]) throw new Error('The wallet returned no account.');
  await ensureChain(p);
  account = accs[0];
  wallet = createWalletClient({ account, chain: pub().chain, transport: custom(p) });
  p.on?.('accountsChanged', (a) => {
    account = (a as Address[])[0];
    if (account) wallet = createWalletClient({ account, chain: pub().chain, transport: custom(p) });
    notify();
  });
  notify();
  return account;
}

/** Sends a contract call through the wallet and waits for it to be mined. Throws on revert. */
export async function send(address: Address, abi: Abi, functionName: string, args: unknown[], value?: bigint): Promise<{ hash: Hash; blockNumber: bigint }> {
  if (!wallet || !account) await connect();
  await ensureChain(provider()!);
  // Simulate first so a revert shows its reason before the wallet pops up.
  const { request } = await pub().simulateContract({ address, abi, functionName, args, value, account: account! });
  const hash = await wallet!.writeContract(request as never);
  const r = await pub().waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error(`Transaction failed: ${hash}`);
  return { hash, blockNumber: r.blockNumber };
}

export function walletButton(): HTMLElement {
  const btn = h('button', { class: 'ghost' }, 'Connect wallet');
  const paint = () => {
    btn.textContent = account ? shortAddr(account) : 'Connect wallet';
    btn.title = account ?? '';
  };
  btn.addEventListener('click', async () => {
    try {
      await connect();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  });
  onAccountChange(paint);
  paint();
  return btn;
}

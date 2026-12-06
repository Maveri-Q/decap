/**
 * Minimal read-only X Layer access for TapeOut processors (no dependencies).
 * Selectors are from TAP-02 §6 and were checked on X Layer on 2026-12-04.
 */
import { decode, hexToBytes, bytesToHex, type Netlist, type RefResolver } from './netlist.js';

export const XLAYER_RPCS = ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com'];
export const FACTORY = '0x1f09daefa827f02cbb40967cc91b259763760761';

const SEL = {
  netlist: '3fc4be56',
  circuitInfo: '084d60f1',
  eval: '934d06ea',
  nextId: '61b8ce8c',
  cpuCount: 'a94da8a7',
  cpuAt: '4bc7cbbd',
  isCPU: '', // computed lazily below is not needed: we use cpuCount/cpuAt
};

const word = (n: bigint | number) => BigInt(n).toString(16).padStart(64, '0');

function encodeBytesArg(b: Uint8Array): string {
  const hex = bytesToHex(b, false);
  return word(b.length) + hex.padEnd(Math.ceil(hex.length / 64) * 64, '0');
}

function decodeBytesRet(ret: string): Uint8Array {
  const h = ret.replace(/^0x/, '');
  const len = Number(BigInt('0x' + h.slice(64, 128)));
  return hexToBytes(h.slice(128, 128 + 2 * len));
}

export class Rpc {
  constructor(private readonly urls: string[] = XLAYER_RPCS, private readonly retries = 4) {}

  async request(method: string, params: unknown[]): Promise<unknown> {
    let last: unknown;
    for (let attempt = 0; attempt < this.retries; attempt++) {
      for (const url of this.urls) {
        try {
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
            signal: AbortSignal.timeout(20_000),
          });
          const j = (await res.json()) as { result?: unknown; error?: { message: string } };
          if (j.error) throw new RpcRevert(j.error.message);
          return j.result;
        } catch (e) {
          if (e instanceof RpcRevert) throw e;
          last = e;
        }
      }
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
    throw new Error(`RPC failed after retries: ${String(last)}`);
  }

  call(to: string, data: string, block: string = 'latest'): Promise<string> {
    return this.request('eth_call', [{ to, data }, block]) as Promise<string>;
  }

  async blockNumber(): Promise<bigint> {
    return BigInt((await this.request('eth_blockNumber', [])) as string);
  }
}

export class RpcRevert extends Error {}

export interface CircuitInfo {
  nIn: number;
  nOut: number;
  nState: number;
  gateCount: number;
}

/** Read-only view of one TapeOut processor (circuits contract). */
export class Processor {
  constructor(public readonly rpc: Rpc, public readonly address: string, public readonly block = 'latest') {}

  async circuitCount(): Promise<number> {
    // On X Layer nextId() returns the LAST assigned id (= count). See docs/TAPEOUT_NOTES.md §5.
    return Number(BigInt(await this.rpc.call(this.address, '0x' + SEL.nextId, this.block)));
  }

  async info(id: bigint | number): Promise<CircuitInfo> {
    const h = (await this.rpc.call(this.address, '0x' + SEL.circuitInfo + word(id), this.block)).slice(2);
    const f = (i: number) => Number(BigInt('0x' + h.slice(64 * i, 64 * (i + 1))));
    return { nIn: f(0), nOut: f(1), nState: f(2), gateCount: f(3) };
  }

  async netlistBytes(id: bigint | number): Promise<Uint8Array> {
    return decodeBytesRet(await this.rpc.call(this.address, '0x' + SEL.netlist + word(id), this.block));
  }

  async netlist(id: bigint | number): Promise<Netlist> {
    const [info, bytes] = await Promise.all([this.info(id), this.netlistBytes(id)]);
    return { nIn: info.nIn, nOut: info.nOut, elements: decode(bytes) };
  }

  async eval(id: bigint | number, inputs: Uint8Array): Promise<Uint8Array> {
    const data = '0x' + SEL.eval + word(id) + word(64) + encodeBytesArg(inputs);
    return decodeBytesRet(await this.rpc.call(this.address, data, this.block));
  }
}

export async function cpuAt(rpc: Rpc, i: number): Promise<string> {
  return '0x' + (await rpc.call(FACTORY, '0x' + SEL.cpuAt + word(i))).slice(-40);
}

/**
 * Fetches a circuit and its whole REF closure, and returns a synchronous resolver
 * for the simulator. Every REF target found on chain is treated as registered.
 */
export async function loadWithRefs(
  rpc: Rpc,
  cpu: string,
  id: bigint,
  block = 'latest',
): Promise<{ netlist: Netlist; refs: RefResolver }> {
  const cache = new Map<string, Netlist>();
  const key = (c: string, i: bigint) => `${c.toLowerCase()}#${i}`;
  const visit = async (c: string, i: bigint, depth: number): Promise<Netlist> => {
    if (depth > 64) throw new Error('REF depth');
    const k = key(c, i);
    const hit = cache.get(k);
    if (hit) return hit;
    const n = await new Processor(rpc, c, block).netlist(i);
    cache.set(k, n);
    for (const e of n.elements) if (e.op === 'REF') await visit(e.cpu, e.id, depth + 1);
    return n;
  };
  const netlist = await visit(cpu, id, 0);
  const cpus = new Set([...cache.keys()].map((k) => k.split('#')[0]!));
  return {
    netlist,
    refs: { isCPU: (c) => cpus.has(c.toLowerCase()), get: (c, i) => cache.get(key(c, i)) },
  };
}

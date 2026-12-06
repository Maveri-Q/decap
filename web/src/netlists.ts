/** Loads a chip's netlist from the chain and flattens it (sub-circuit calls inlined), in the browser. */
import { Rpc, loadWithRefs } from '../../chips/src/chain';
import { flatten, type Netlist } from '../../chips/src/netlist';
import { config } from './config';

const cache = new Map<string, Promise<Netlist>>();

export function loadFlat(processor: string, id: bigint): Promise<Netlist> {
  const key = `${processor.toLowerCase()}:${id}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const { netlist, refs } = await loadWithRefs(new Rpc([config().rpc]), processor.toLowerCase(), id);
      if (netlist.elements.some((e) => e.op === 'LATCH')) throw new Error('Chips with memory (latches) are not supported here.');
      return flatten(netlist, refs);
    })();
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

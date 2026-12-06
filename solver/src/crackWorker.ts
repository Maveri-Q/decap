/** Child process that runs one crack, so the parent can stop it after a time limit. */
import { crackBounty } from './crack.js';
import type { Bounty } from './arena.js';

process.once('message', async (msg: { rpcUrl: string; bounty: Bounty; known: Map<number, number> }) => {
  try {
    const c = await crackBounty(msg.rpcUrl, msg.bounty, msg.known);
    process.send!({ ok: true, crack: c }, () => process.exit(0));
  } catch (e) {
    process.send!({ ok: false, error: String(e instanceof Error ? e.message : e) }, () => process.exit(0));
  }
});

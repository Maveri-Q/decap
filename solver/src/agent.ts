/**
 * LLM agent mode. An LLM runs the bot's loop through tool calls: it picks an open bounty, decides
 * whether it's worth the gas, calls the SAT tools, then commits and reveals.
 *
 * What the LLM controls: which bounty, whether to go ahead, which tool next, the explanation.
 * What code controls (the LLM can't override these):
 *   - this arena only (the Arena object is bound to ARENA_ADDRESS; tools take a bounty id only)
 *   - every answer is checked before it is sent, and the LLM never sees or supplies answer bytes
 *   - a spending cap on gas, checked before every transaction
 *   - a limit on tool calls and on total time, and a time limit per crack
 *   - nothing is sent without --send, and on X Layer mainnet without --mainnet (checked in cli.ts)
 * MiniSat does all the cracking. If the LLM fails, fixed code takes over (see `fallback`).
 */
import { randomBytes } from 'node:crypto';
import { formatEther, type Hex } from 'viem';
import { intToBits, packBits, bytesToHex } from '../../chips/src/netlist.js';
import { Arena, LABELS, Mode, SpendCapError, Status, commitHash, type Bounty } from './arena.js';
import { runBounty } from './bot.js';
import { CrackTimeout, crackWithTimeout, loadFlat, passesChallenges, type Crack } from './crack.js';
import { template } from './explain.js';
import type { LlmProvider, LlmTurn, ToolCall, ToolDecl } from './llm.js';
import { Logger, type RunLog } from './runlog.js';

export const AGENT_NAME = 'decap-agent';
export const AGENT_VERSION = '0.1.0';
const MIN_REVEAL_DELAY = 2n;
const REVEAL_WINDOW = 240n;

/** Rough gas per call, measured on a fork of X Layer with the real TapeOut processor (docs/TAPEOUT_NOTES.md). */
const GAS = { commit: 150_000n, revealOutputOne: 1_500_000n, revealPerChallenge: 1_200_000n, finalize: 380_000n, withdraw: 60_000n };

export interface AgentOptions {
  /** Send transactions. Off = the agent can read and crack, but commit is refused. */
  send: boolean;
  finalize: boolean;
  withdraw: boolean;
  /** Most gas the agent may spend in this run, in wei. */
  maxSpendWei: bigint;
  maxToolCalls?: number;
  timeoutSeconds?: number;
  crackTimeoutSeconds?: number;
  /** Only this bounty may be attacked. */
  bountyId?: bigint;
  logDir?: string;
  quiet?: boolean;
}

interface Work {
  crack?: Crack;
  checked?: boolean;
  salt?: Hex;
  commitBlock?: bigint;
  won?: boolean;
  finalized?: boolean;
}

class LimitError extends Error {}

export const SYSTEM_PROMPT = `You run the DECAP solver bot. DECAP is an on-chain arena: defenders post logic chips with a prize, and whoever proves the hidden answer first wins.

Two kinds of bounty:
- crackme (OUTPUT_ONE): find an input that makes the chip output 1. Tool: sat_crack.
- locked (MATCH_ORACLE): find the key that makes the locked chip match a public unlocked chip. Tool: sat_attack. The arena checks the key on random challenge inputs after you commit, so an approximate key can win.

Your job, step by step:
1. list_open_bounties, then read_bounty and estimate_cost for the promising ones.
2. Pick ONE bounty. Go ahead only if the prize after the fee is clearly more than the estimated gas, and the chip looks crackable in the time limit. Big chips with many hidden bits (e.g. 64-bit SPECK) may not crack; say so and skip them.
3. Crack it (sat_crack or sat_attack). If it fails or times out, you may try another bounty.
4. check_answer. Then commit, then reveal. If the reveal is accepted, call finalize, then withdraw.
5. Call finish with a short plain-English summary: which bounty, why, what happened, the numbers. Use only facts from tool results. Say that the SAT solver did the cracking.

Rules: you never see the answer bytes; code keeps them and checks them. Code enforces a gas spending cap and time limits; if a tool returns an error, read it and decide what to do. Never retry the same failing call more than twice. Be brief.`;

export const TOOLS: ToolDecl[] = [
  { name: 'list_open_bounties', description: 'Open bounties in this arena: prize, size, hints, time left.', parameters: { type: 'object', properties: {} } },
  {
    name: 'read_bounty',
    description: 'Full facts for one bounty, including the chip size (NAND gates, inputs).',
    parameters: { type: 'object', properties: { id: { type: 'integer', description: 'bounty id' } }, required: ['id'] },
  },
  {
    name: 'estimate_cost',
    description: 'Rough gas cost to commit, reveal, finalize and withdraw, vs the prize after the arena fee, and the spending cap left.',
    parameters: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
  },
  {
    name: 'sat_crack',
    description: 'crackme bounties only: SAT-solve for an input that makes the chip output 1. Uses the public hint bits.',
    parameters: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
  },
  {
    name: 'sat_attack',
    description: 'locked bounties only: SAT attack against the public unlocked chip (exact, switching to AppSAT-style approximate if needed).',
    parameters: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
  },
  {
    name: 'check_answer',
    description: 'Check the found answer by running the real chip on-chain (free read). Must pass before commit.',
    parameters: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
  },
  {
    name: 'commit',
    description: 'Send the commit transaction (a hash of the checked answer). Costs gas.',
    parameters: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
  },
  {
    name: 'reveal',
    description: 'Wait 2 blocks after the commit, check the key on the arena challenge inputs, then reveal. Costs gas.',
    parameters: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
  },
  {
    name: 'finalize',
    description: 'After an accepted reveal, wait for the claim period (about 60 blocks) and close the bounty to get paid. Costs gas.',
    parameters: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
  },
  { name: 'withdraw', description: 'Withdraw winnings to the agent wallet. Costs gas.', parameters: { type: 'object', properties: {} } },
  {
    name: 'finish',
    description: 'End the run with a short plain-English summary of what happened and why.',
    parameters: { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'] },
  },
];

const native = (wei: bigint) => `${formatEther(wei)}`;

export async function runAgent(arena: Arena, provider: LlmProvider | null, opts: AgentOptions): Promise<RunLog> {
  const limits = {
    maxSpendWei: opts.maxSpendWei.toString(),
    maxToolCalls: opts.maxToolCalls ?? 30,
    timeoutSeconds: opts.timeoutSeconds ?? 1800,
    crackTimeoutSeconds: opts.crackTimeoutSeconds ?? 600,
  };
  const log: RunLog = {
    bot: AGENT_NAME,
    version: AGENT_VERSION,
    chainId: arena.chain.id,
    arena: arena.address,
    bountyId: opts.bountyId?.toString() ?? 'none',
    solver: arena.account?.address,
    startedAt: new Date().toISOString(),
    outcome: 'running',
    steps: [],
    llm: provider ? { provider: provider.name, model: provider.model } : { provider: 'none', model: 'no LLM key set' },
    decisions: [],
    limits,
    spentWei: '0',
  };
  const L = new Logger(log, opts.logDir, opts.quiet);
  const agent = new Agent(arena, opts, limits, L);

  if (!provider) {
    await agent.fallback('no LLM key set (LLM_API_KEY)');
  } else {
    try {
      const summary = await agent.loop(provider);
      if (summary) log.explanation = { by: `${provider.name} (${provider.model}), the agent itself`, text: summary };
    } catch (e) {
      const why = e instanceof LimitError ? e.message : `the LLM failed: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`;
      await agent.fallback(why);
    }
  }
  agent.settleOutcome();
  if (log.fallback) {
    const base = agent.baseline();
    const prefix =
      provider && log.decisions!.length ? `The LLM agent started the run, then stopped (${log.fallback}).` : `The LLM agent could not start (${log.fallback}).`;
    log.explanation = {
      by: 'template (fallback)',
      text:
        `${prefix} Fixed code finished the job` +
        (base ? `: the fixed-rule bot ran bounty ${base.bountyId} and the outcome was "${base.outcome}". Its own run log has the details. ${base.explanation?.text ?? ''}` : '. See the steps above.'),
    };
  }
  if (!log.explanation) log.explanation = { by: 'template (no agent summary)', text: template(log) };
  L.save();
  return log;
}

class Agent {
  private readonly work = new Map<string, Work>();
  private spent = 0n;
  private calls = 0;
  private readonly deadline: number;
  private focus?: bigint;
  private fellBack?: RunLog;

  constructor(
    private readonly arena: Arena,
    private readonly opts: AgentOptions,
    private readonly limits: NonNullable<RunLog['limits']>,
    private readonly L: Logger,
  ) {
    this.deadline = Date.now() + limits.timeoutSeconds * 1000;
  }

  private get log(): RunLog {
    return this.L.log;
  }

  private w(id: bigint): Work {
    const k = id.toString();
    let x = this.work.get(k);
    if (!x) this.work.set(k, (x = {}));
    return x;
  }

  private capLeft(): bigint {
    return this.opts.maxSpendWei - this.spent;
  }

  private setFocus(id: bigint): void {
    this.focus = id;
    this.log.bountyId = id.toString();
  }

  private spend(r: { costWei: bigint }): void {
    this.spent += r.costWei;
    this.log.spentWei = this.spent.toString();
  }

  async loop(provider: LlmProvider): Promise<string | undefined> {
    const chat = provider.chat(SYSTEM_PROMPT, TOOLS);
    const intro =
      `Arena ${this.arena.address} on chain ${this.arena.chain.id}. ` +
      `Sending transactions: ${this.opts.send ? 'yes' : 'no (dry run: commit will be refused)'}. ` +
      `Gas spending cap: ${native(this.opts.maxSpendWei)} native tokens. ` +
      (this.opts.bountyId !== undefined ? `You may only attack bounty ${this.opts.bountyId}. ` : '') +
      'Start.';
    let turn: LlmTurn = await chat.send({ text: intro });
    let idle = 0;
    for (;;) {
      if (turn.text.trim()) this.decide({ text: turn.text.trim() });
      if (!turn.calls.length) {
        if (++idle > 2) throw new Error('the LLM stopped calling tools without calling finish');
        turn = await chat.send({ text: 'Call a tool, or call finish with your summary.' });
        continue;
      }
      idle = 0;
      const results: { call: ToolCall; result: unknown }[] = [];
      for (const call of turn.calls) {
        if (call.name === 'finish') {
          const summary = String(call.args.summary ?? '').trim();
          this.decide({ tool: 'finish', args: {}, result: 'ok' });
          this.L.step('finish', 'the agent ended the run');
          return summary || undefined;
        }
        if (++this.calls > this.limits.maxToolCalls) throw new LimitError(`tool-call limit reached (${this.limits.maxToolCalls})`);
        if (Date.now() > this.deadline) throw new LimitError(`time limit reached (${this.limits.timeoutSeconds} s)`);
        const result = await this.tool(call);
        this.decide({ tool: call.name, args: call.args, result });
        results.push({ call, result });
      }
      turn = await chat.send({ results });
    }
  }

  private decide(d: { text?: string; tool?: string; args?: unknown; result?: unknown }): void {
    this.log.decisions!.push({ at: new Date().toISOString(), ...d });
    if (!this.opts.quiet && d.text) console.log(`[agent] ${d.text.slice(0, 300)}`);
    this.L.save();
  }

  /** Runs one tool. Errors become {error} results so the LLM can react to them. */
  private async tool(call: ToolCall): Promise<unknown> {
    try {
      const id = call.args.id === undefined ? undefined : BigInt(Math.trunc(Number(call.args.id)));
      if (id !== undefined && this.opts.bountyId !== undefined && id !== this.opts.bountyId) {
        return { error: `this run may only attack bounty ${this.opts.bountyId}` };
      }
      switch (call.name) {
        case 'list_open_bounties':
          return await this.listOpen();
        case 'read_bounty':
          return await this.readBounty(need(id));
        case 'estimate_cost':
          return await this.estimate(need(id));
        case 'sat_crack':
          return await this.crack(need(id), Mode.OUTPUT_ONE);
        case 'sat_attack':
          return await this.crack(need(id), Mode.MATCH_ORACLE);
        case 'check_answer':
          return await this.check(need(id));
        case 'commit':
          return await this.commit(need(id));
        case 'reveal':
          return await this.reveal(need(id));
        case 'finalize':
          return await this.finalize(need(id));
        case 'withdraw':
          return await this.withdraw();
        default:
          return { error: `unknown tool ${call.name}` };
      }
    } catch (e) {
      const msg = e instanceof SpendCapError ? `spending cap: ${e.message}` : String(e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : e);
      this.L.step('error', `${call.name}: ${msg.slice(0, 200)}`);
      return { error: msg.slice(0, 300) };
    }
  }

  // ---------------------------------------------------------------- tools

  private async openBounty(id: bigint): Promise<Bounty> {
    const b = await this.arena.bounty(id);
    if (b.status !== Status.OPEN) throw new Error(`bounty ${id} is ${Status[b.status]}, not OPEN`);
    if (BigInt(Math.floor(Date.now() / 1000)) > b.deadline) throw new Error(`bounty ${id} is past its deadline`);
    return b;
  }

  private async listOpen() {
    const n = Number(await this.arena.bountyCount());
    const now = Math.floor(Date.now() / 1000);
    const out = [];
    for (let i = 1; i <= n; i++) {
      const id = BigInt(i);
      if (this.opts.bountyId !== undefined && id !== this.opts.bountyId) continue;
      const b = await this.arena.bounty(id);
      if (b.status !== Status.OPEN || Number(b.deadline) <= now) continue;
      out.push({
        id: i,
        kind: b.mode === Mode.OUTPUT_ONE ? 'crackme' : 'locked',
        prize: native(b.prize),
        answerBits: b.answerBits,
        hintBitsGiven: b.hintsRevealed,
        hiddenBits: b.answerBits - b.hintsRevealed,
        secondsLeft: Number(b.deadline) - now,
        commitsSoFar: b.commits,
        chipNftIncluded: b.nftDeposited,
      });
    }
    this.L.step('list', `${out.length} open bounties`);
    return { open: out };
  }

  private async readBounty(id: bigint) {
    const b = await this.arena.bounty(id);
    const chip = await loadFlat(this.arena.rpcUrl, b.processor, b.circuitId);
    this.setFocus(id);
    this.L.step('read', `bounty ${id}: ${Mode[b.mode]}, ${chip.elements.length} gates, ${b.answerBits} answer bits, ${b.hintsRevealed} hints`);
    return {
      id: Number(id),
      kind: b.mode === Mode.OUTPUT_ONE ? 'crackme' : 'locked',
      status: Status[b.status],
      prize: native(b.prize),
      answerBits: b.answerBits,
      hintBitsGiven: b.hintsRevealed,
      dataBits: b.dataBits,
      challenges: b.challenges,
      nandGates: chip.elements.length,
      chipInputs: chip.nIn,
      deadline: new Date(Number(b.deadline) * 1000).toISOString(),
      commitsSoFar: b.commits,
    };
  }

  private async estimate(id: bigint) {
    const b = await this.arena.bounty(id);
    const [price, feeBps] = await Promise.all([this.arena.pub.getGasPrice(), this.arena.feeBps()]);
    const reveal = b.mode === Mode.OUTPUT_ONE ? GAS.revealOutputOne : GAS.revealPerChallenge * BigInt(b.challenges);
    const gas = GAS.commit + reveal + GAS.finalize + GAS.withdraw;
    const cost = gas * price;
    const prizeAfterFee = (b.prize * BigInt(10_000 - feeBps)) / 10_000n;
    return {
      gasPriceGwei: Number(price) / 1e9,
      estimatedGas: Number(gas),
      estimatedCost: native(cost),
      prizeAfterFee: native(prizeAfterFee),
      profitIfWon: native(prizeAfterFee - cost),
      spendingCapLeft: native(this.capLeft()),
      fitsCap: cost <= this.capLeft(),
      note: 'Rough: gas per call measured on a fork of X Layer. The reveal of a locked chip grows with the number of challenges.',
    };
  }

  private async crack(id: bigint, mode: Mode) {
    const b = await this.openBounty(id);
    if (b.mode !== mode) return { error: `bounty ${id} is ${b.mode === Mode.OUTPUT_ONE ? 'a crackme: use sat_crack' : 'a locked chip: use sat_attack'}` };
    this.setFocus(id);
    const left = Math.floor((this.deadline - Date.now()) / 1000);
    const limit = Math.max(5, Math.min(this.limits.crackTimeoutSeconds, left));
    let c: Crack;
    try {
      c = await crackWithTimeout(this.arena.rpcUrl, b, this.arena.knownBits(b), limit);
    } catch (e) {
      if (!(e instanceof CrackTimeout)) throw e;
      this.L.step('crack', `bounty ${id}: no answer in ${limit} s`);
      return { found: false, reason: `no answer within ${limit} seconds; the chip held` };
    }
    const w = this.w(id);
    w.crack = c;
    w.checked = false;
    this.log.mode = Mode[b.mode];
    this.log.plan = c.plan;
    this.log.stats = c.stats;
    if (c.exact !== undefined) this.log.exact = c.exact;
    const seconds = Number((c.stats.ms / 1000).toFixed(2));
    if (!c.answerHex) {
      this.L.step('crack', `bounty ${id}: no answer exists with the current hints (${c.plan.strategy})`);
      return { found: false, reason: 'the solver proved no answer exists with the current hints', seconds };
    }
    this.L.step('crack', `bounty ${id}: ${c.plan.strategy} found an answer in ${seconds} s` + (c.exact === false ? ` (approximate: wrong on ${c.keyCheck?.wrong} of ${c.keyCheck?.tested} inputs tested)` : ''));
    return {
      found: true,
      strategy: c.plan.strategy,
      seconds,
      dips: c.stats.iterations,
      exactKey: c.exact,
      keyWrongOnInputs: c.keyCheck ? `${c.keyCheck.wrong} of ${c.keyCheck.tested}` : undefined,
    };
  }

  /** Runs the real chip on-chain (free reads) with the answer. Never trusts the LLM. */
  private async check(id: bigint) {
    const b = await this.arena.bounty(id);
    const w = this.w(id);
    if (!w.crack?.answerHex || !w.crack.answerBits) return { error: 'no answer yet: crack first' };
    const hex = (bits: number[]) => bytesToHex(packBits(bits)) as Hex;
    if (b.mode === Mode.OUTPUT_ONE) {
      const out = await this.arena.evalChip(b.processor, b.circuitId, w.crack.answerHex);
      const ok = (parseInt(out.slice(2, 4) || '0', 16) & 1) === 1;
      w.checked = ok;
      this.L.step('check', ok ? 'on-chain eval outputs 1' : 'on-chain eval does NOT output 1');
      return { passed: ok, how: 'ran the real chip on-chain with the answer' };
    }
    // Locked chip: compare the real locked chip (with our key) and the real oracle on random inputs.
    let bad = 0;
    const tries = 6;
    for (let i = 0; i < tries; i++) {
      const x = BigInt('0x' + randomBytes(8).toString('hex')) % (1n << BigInt(b.dataBits));
      const xb = intToBits(x, b.dataBits);
      const [lo, or] = await Promise.all([
        this.arena.evalChip(b.processor, b.circuitId, hex([...xb, ...w.crack.answerBits])),
        this.arena.evalChip(b.oracleProcessor, b.oracleId, hex(xb)),
      ]);
      if (lo !== or) bad++;
    }
    const keyOk = w.crack.exact === true || (w.crack.keyCheck !== undefined && w.crack.keyCheck.wrong * 4096 <= w.crack.keyCheck.tested);
    w.checked = bad === 0 && keyOk;
    this.L.step('check', `on-chain: key matched the unlocked chip on ${tries - bad} of ${tries} random inputs; local error rate ${w.crack.keyCheck ? `${w.crack.keyCheck.wrong}/${w.crack.keyCheck.tested}` : '0'}`);
    return { passed: w.checked, onChainMatches: `${tries - bad} of ${tries}`, exactKey: w.crack.exact };
  }

  private async commit(id: bigint) {
    const w = this.w(id);
    if (!w.crack?.answerHex) return { error: 'no answer: crack first' };
    if (!w.checked) return { error: 'answer not checked, or it failed the check: call check_answer first' };
    if (!this.opts.send) {
      this.L.step('dry-run', 'commit refused: this is a dry run (no --send)');
      return { sent: false, reason: 'dry run: sending is off. Finish and report what you would have done.' };
    }
    await this.openBounty(id);
    const solver = this.arena.solver;
    const label = await this.arena.labelOf(solver);
    const salt = ('0x' + randomBytes(32).toString('hex')) as Hex;
    // Keep the salt in the log before sending, so a crash can't lose the commit.
    w.salt = salt;
    this.log.salt = salt;
    this.log.answer = w.crack.answerHex;
    this.L.save();
    const hash = commitHash(id, w.crack.answerHex, salt, solver);
    const r = await this.arena.commit(id, hash, this.capLeft());
    this.spend(r);
    w.commitBlock = r.block;
    this.log.commitBlock = r.block.toString();
    this.L.step('commit', `committed hash ${hash.slice(0, 18)}... as ${LABELS[label]}`, { tx: r.hash, block: r.block.toString(), gasUsed: r.gasUsed.toString() });
    return { sent: true, block: Number(r.block), gasUsed: Number(r.gasUsed), revealFromBlock: Number(r.block + MIN_REVEAL_DELAY), walletLabel: LABELS[label] };
  }

  private async reveal(id: bigint) {
    const w = this.w(id);
    if (!w.crack?.answerHex || !w.salt || w.commitBlock === undefined) return { error: 'nothing committed for this bounty' };
    const now = await this.arena.waitForBlock(w.commitBlock + MIN_REVEAL_DELAY);
    if (now > w.commitBlock + REVEAL_WINDOW) return { error: 'the reveal window (240 blocks) has passed; commit again' };
    const b = await this.arena.bounty(id);
    if (b.mode === Mode.MATCH_ORACLE) {
      const xs = await this.arena.challengeInputs(id, w.commitBlock, this.arena.solver);
      if (!passesChallenges(w.crack, b.dataBits, xs)) {
        this.L.step('check', `key fails one of the ${xs.length} challenge inputs; not revealing`);
        return { revealed: false, reason: `the key fails one of the arena's ${xs.length} challenge inputs, so revealing would lose. Not sent.` };
      }
      this.L.step('check', `key passes all ${xs.length} challenge inputs locally`);
    }
    const r = await this.arena.reveal(id, w.crack.answerHex, w.salt, this.capLeft());
    this.spend(r);
    const after = await this.arena.bounty(id);
    w.won = after.winner.toLowerCase() === this.arena.solver.toLowerCase();
    this.L.step('reveal', w.won ? `accepted; claim period ends at block ${after.claimEndBlock}` : 'revealed, but the arena did not accept us as winner', {
      tx: r.hash,
      block: r.block.toString(),
      gasUsed: r.gasUsed.toString(),
    });
    return { revealed: true, accepted: w.won, claimEndBlock: Number(after.claimEndBlock), gasUsed: Number(r.gasUsed) };
  }

  private async finalize(id: bigint) {
    if (!this.opts.finalize) return { error: 'finalize is turned off for this run (--no-finalize)' };
    const b = await this.arena.bounty(id);
    if (b.status !== Status.PENDING) return { error: `bounty is ${Status[b.status]}, not PENDING` };
    await this.arena.waitForBlock(b.claimEndBlock + 1n);
    const r = await this.arena.finalize(id, this.capLeft());
    this.spend(r);
    const done = await this.arena.bounty(id);
    const ours = done.status === Status.CRACKED && done.winner.toLowerCase() === this.arena.solver.toLowerCase();
    this.w(id).finalized = ours;
    this.L.step('finalize', ours ? `paid out${done.nftDeposited ? ' and chip NFT sent to the agent' : ''}` : `finalized; status ${Status[done.status]}`, {
      tx: r.hash,
      gasUsed: r.gasUsed.toString(),
    });
    return { status: Status[done.status], weWon: ours, chipNftToUs: ours && done.nftDeposited };
  }

  private async withdraw() {
    if (!this.opts.withdraw) return { error: 'withdraw is turned off for this run (--no-withdraw)' };
    const owed = await this.arena.balanceOf(this.arena.solver);
    if (owed === 0n) return { withdrawn: '0', note: 'nothing to withdraw' };
    const r = await this.arena.withdraw(this.capLeft());
    this.spend(r);
    this.L.step('withdraw', `withdrew ${owed} wei to the agent wallet`, { tx: r.hash, gasUsed: r.gasUsed.toString() });
    return { withdrawn: native(owed) };
  }

  // ---------------------------------------------------------------- fallback and outcome

  /**
   * The LLM failed (or there is none). Fixed code finishes the job:
   * - a commit waiting to be revealed: reveal it (with the challenge check), then finalize and withdraw
   * - nothing committed yet: the fixed-rule bot (the SAT baseline flow) runs on the bounty in focus,
   *   or on the open bounty with the biggest prize
   */
  async fallback(why: string): Promise<void> {
    this.log.fallback = why;
    this.L.step('fallback', `${why}; fixed code takes over`);
    try {
      const pending = [...this.work.entries()].find(([, w]) => w.commitBlock !== undefined && !w.won);
      const won = [...this.work.entries()].find(([, w]) => w.won && !w.finalized);
      if (pending) {
        const id = BigInt(pending[0]);
        const r = await this.reveal(id);
        if ((r as { accepted?: boolean }).accepted && this.opts.finalize) {
          await this.finalize(id);
          if (this.opts.withdraw) await this.withdraw();
        }
        return;
      }
      if (won) {
        if (this.opts.finalize) await this.finalize(BigInt(won[0]));
        if (this.opts.withdraw) await this.withdraw();
        return;
      }
      const target = this.opts.bountyId ?? this.focus ?? (await this.biggestPrize());
      if (target === undefined) {
        this.L.step('fallback', 'no open bounty to attack');
        return;
      }
      this.setFocus(target);
      // The fixed-rule bot writes its own run log; this log links to it by bounty id.
      const base = await runBounty(this.arena, target, {
        send: this.opts.send,
        finalize: this.opts.finalize,
        withdraw: this.opts.withdraw,
        logDir: this.opts.logDir,
        quiet: this.opts.quiet,
        timeoutSeconds: this.limits.crackTimeoutSeconds,
      });
      this.fellBack = base;
      this.L.step('fallback', `fixed-rule bot ran bounty ${target}: ${base.outcome}`);
    } catch (e) {
      this.L.step('error', `fallback failed: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`);
    }
  }

  baseline(): RunLog | undefined {
    return this.fellBack;
  }

  private async biggestPrize(): Promise<bigint | undefined> {
    const { open } = await this.listOpen();
    const best = [...open].sort((a, b) => Number(b.prize) - Number(a.prize))[0];
    return best ? BigInt(best.id) : undefined;
  }

  settleOutcome(): void {
    const log = this.log;
    if (this.fellBack) {
      log.outcome = this.fellBack.outcome;
      return;
    }
    const ws = [...this.work.values()];
    if (ws.some((w) => w.finalized)) log.outcome = 'cracked';
    else if (ws.some((w) => w.won)) log.outcome = 'pending';
    else if (log.steps.some((s) => s.step === 'dry-run')) log.outcome = 'dry-run';
    else if (ws.some((w) => w.crack && !w.crack.answerHex) || log.steps.some((s) => s.step === 'crack' && s.detail.includes('no answer'))) log.outcome = 'no-answer';
    else log.outcome = 'stopped';
  }
}

function need(id: bigint | undefined): bigint {
  if (id === undefined) throw new Error('missing bounty id');
  return id;
}

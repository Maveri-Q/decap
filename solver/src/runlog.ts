/**
 * Run log: written as JSON and Markdown after every step, so a crash never loses the salt
 * needed to reveal, and the web app can show the run later.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Step {
  at: string;
  step: string;
  detail: string;
  tx?: string;
  block?: string;
  gasUsed?: string;
}

export interface RunLog {
  bot: string;
  version: string;
  chainId: number;
  arena: string;
  bountyId: string;
  solver?: string;
  startedAt: string;
  mode?: string;
  plan?: unknown;
  stats?: unknown;
  answer?: string;
  /** MATCH_ORACLE: true if the key is proven exact, false if approximate (AppSAT-style). */
  exact?: boolean;
  /** Kept so a reveal can be retried after a crash. Not secret once revealed. */
  salt?: string;
  commitBlock?: string;
  outcome: 'running' | 'cracked' | 'pending' | 'no-answer' | 'dry-run' | 'stopped' | 'error';
  steps: Step[];
  explanation?: { by: string; text: string };
  /** Agent mode only: which LLM drove the tools. */
  llm?: { provider: string; model: string };
  /** Agent mode only: what the LLM said and which tool it called, in order. */
  decisions?: { at: string; text?: string; tool?: string; args?: unknown; result?: unknown }[];
  /** Agent mode only: set when the LLM failed and fixed code took over. */
  fallback?: string;
  /** Agent mode only: the hard limits code enforced, and the gas actually spent. */
  limits?: { maxSpendWei: string; maxToolCalls: number; timeoutSeconds: number; crackTimeoutSeconds: number };
  spentWei?: string;
}

const here = dirname(fileURLToPath(import.meta.url));
export const RUNS_DIR = resolve(here, '../runs');

export class Logger {
  readonly file: string;

  constructor(readonly log: RunLog, dir = RUNS_DIR, private readonly quiet = false) {
    mkdirSync(dir, { recursive: true });
    const stamp = log.startedAt.replace(/[:.]/g, '-');
    this.file = resolve(dir, `bounty-${log.bountyId}-chain${log.chainId}-${stamp}`);
  }

  step(step: string, detail: string, extra: Partial<Step> = {}): void {
    this.log.steps.push({ at: new Date().toISOString(), step, detail, ...extra });
    if (!this.quiet) console.log(`[${step}] ${detail}${extra.tx ? `  tx ${extra.tx}` : ''}`);
    this.save();
  }

  save(): void {
    writeFileSync(this.file + '.json', JSON.stringify(this.log, null, 2) + '\n');
    writeFileSync(this.file + '.md', toMarkdown(this.log));
  }
}

export function toMarkdown(l: RunLog): string {
  const lines = [
    `# DECAP ${l.llm ? 'agent' : 'solver'} run: bounty ${l.bountyId}`,
    '',
    `- Bot: ${l.bot} v${l.version}${l.llm ? ` (LLM agent: ${l.llm.provider} ${l.llm.model})` : ' (SAT baseline)'}, declares itself an AI agent on the arena`,
    `- Chain: ${l.chainId}, arena \`${l.arena}\``,
    `- Solver wallet: ${l.solver ?? 'none (read-only run)'}`,
    `- Started: ${l.startedAt}`,
    `- Outcome: **${l.outcome}**`,
  ];
  if (l.mode) lines.push(`- Mode: ${l.mode}`);
  if (l.answer) lines.push(`- Answer: \`${l.answer}\``);
  if (l.exact !== undefined) lines.push(`- Key: ${l.exact ? 'exact (proven right on every input)' : 'approximate (right on almost every input; the arena checks random samples)'}`);
  if (l.stats) lines.push(`- Solver stats: \`${JSON.stringify(l.stats)}\``);
  lines.push('', '## Steps', '', '| Time (UTC) | Step | What happened | Tx |', '|---|---|---|---|');
  for (const s of l.steps) lines.push(`| ${s.at.slice(11, 19)} | ${s.step} | ${s.detail.replace(/\|/g, '/')} | ${s.tx ?? ''} |`);
  if (l.llm) {
    lines.push('', `## Agent decisions (${l.llm.provider} ${l.llm.model})`, '');
    for (const d of l.decisions ?? []) {
      if (d.text) lines.push(`- ${d.at.slice(11, 19)} said: ${d.text.replace(/\s+/g, ' ').slice(0, 500)}`);
      if (d.tool) lines.push(`- ${d.at.slice(11, 19)} called \`${d.tool}(${JSON.stringify(d.args ?? {})})\` -> \`${JSON.stringify(d.result ?? null).slice(0, 300)}\``);
    }
    if (l.fallback) lines.push('', `**Fallback:** ${l.fallback}`);
    if (l.limits) lines.push('', `Hard limits set by code: spend cap ${l.limits.maxSpendWei} wei, ${l.limits.maxToolCalls} tool calls, ${l.limits.timeoutSeconds} s in total, ${l.limits.crackTimeoutSeconds} s per crack. Gas spent: ${l.spentWei ?? '0'} wei.`);
  }
  if (l.explanation) lines.push('', `## In plain words (written by ${l.explanation.by})`, '', l.explanation.text);
  lines.push(
    '',
    '---',
    l.llm
      ? 'LLM agent mode: the LLM chose the bounty and called the tools. The SAT solver (MiniSat) did the cracking. Code checked every answer before sending and enforced the limits above.'
      : 'The SAT solver (MiniSat) does the cracking. The strategy is a fixed rule by bounty mode. An LLM, if used, only writes the explanation above.',
  );
  return lines.join('\n') + '\n';
}

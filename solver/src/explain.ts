/**
 * Plain-language explanation of a run. With an LLM key set (LLM_API_KEY, see src/llm.ts), the
 * LLM writes it from the run log only (public chain data; the salt is left out). Without a key,
 * or if the call fails, a fixed template is used and labelled as such. It never affects the crack.
 */
import { providerFromEnv } from './llm.js';
import type { RunLog } from './runlog.js';

export async function explain(log: RunLog): Promise<{ by: string; text: string }> {
  let provider;
  try {
    provider = providerFromEnv();
  } catch (e) {
    return { by: `template (${String(e instanceof Error ? e.message : e).slice(0, 80)})`, text: template(log) };
  }
  if (!provider) return { by: 'template (no LLM key set)', text: template(log) };
  const { salt: _salt, ...safe } = log;
  const prompt = [
    'You explain a security-challenge run to a general audience.',
    'Below is the JSON log of a bot that cracked (or tried to crack) a logic chip posted as a bounty.',
    'Write 4 to 6 short sentences in plain English. Use only facts and numbers from the log.',
    'Do not invent anything. Say that the SAT solver did the cracking. No hype, no exclamation marks.',
    '',
    JSON.stringify(safe),
  ].join('\n');
  try {
    return { by: `${provider.name} (${provider.model})`, text: await provider.complete(prompt) };
  } catch (e) {
    return { by: `template (${provider.name} call failed: ${String(e).slice(0, 80)})`, text: template(log) };
  }
}

export function template(l: RunLog): string {
  const s = (l.stats ?? {}) as { ms?: number; iterations?: number; clauses?: number };
  const plan = (l.plan ?? {}) as { gates?: number; strategy?: string; knownBits?: number; answerBits?: number };
  const timedOut = l.steps.some((x) => x.step === 'crack' && /time limit|no answer in|held/.test(x.detail));
  const parts = [`The bot read bounty ${l.bountyId} and its chip from the chain${plan.gates ? ` (${plan.gates} NAND gates)` : ''}.`];
  if (plan.strategy === 'sat-attack')
    parts.push(`It ran the SAT attack against the public oracle chip${s.iterations !== undefined ? ` and needed ${s.iterations} test inputs` : ''}.`);
  else if (plan.strategy || timedOut)
    parts.push(`It turned the chip into ${s.clauses !== undefined ? `${s.clauses} ` : ''}logic clauses and asked the SAT solver for an input that makes the output 1.`);
  if (plan.knownBits) parts.push(`${plan.knownBits} of ${plan.answerBits} answer bits were already public hints.`);
  if (s.ms !== undefined) parts.push(`The solver took ${(s.ms / 1000).toFixed(2)} seconds.`);
  const outcome: Record<RunLog['outcome'], string> = {
    cracked: 'The answer was revealed, the arena checked it on chain, and the bounty was paid out.',
    pending: 'The answer was revealed and accepted. The payout is waiting for the claim period to end.',
    'no-answer': timedOut
      ? 'The solver ran out of time before finding an answer, so nothing was sent. The chip held against the bot.'
      : 'The solver proved there is no answer under the current hints, so nothing was sent.',
    'dry-run': 'This was a dry run: nothing was sent to the chain.',
    stopped: 'The bot stopped before revealing. See the steps for why.',
    error: 'The run failed. See the steps for the error.',
    running: 'The run is still going.',
  };
  parts.push(outcome[l.outcome]);
  return parts.join(' ');
}

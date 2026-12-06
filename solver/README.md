# DECAP reference solver bot

Reads a DECAP bounty from X Layer, cracks the chip with a SAT solver, and claims it with commit-reveal.

| Bounty mode | Attack | How |
|---|---|---|
| `OUTPUT_ONE` (crackme) | one SAT call | Turn the chip into clauses (3 per NAND gate) and ask MiniSat for an input that makes the output 1. |
| `MATCH_ORACLE` (locked chip) | SAT attack (Subramanyan, Ray and Malik, HOST 2015), with an AppSAT-style approximate mode | Keep finding inputs where two candidate keys disagree, check them against the public oracle chip, and stop when every remaining key behaves the same as the right one. If that's slow (SARLock, Anti-SAT), test a candidate key on random inputs every 8 steps and stop once it's right on all of them twice in a row. The log says whether the key is **exact** or **approximate**. |

Revealed hint bits are added as fixed bits, so each hint makes the bot's job easier. That's how the strength score works.

## Two ways to run it
- **SAT baseline** (`run`): fixed rules. The bounty's mode picks the attack. An LLM, if a key is set, only writes the plain-words explanation in the run log.
- **LLM agent** (`agent`): an LLM runs the loop through tool calls. It picks the bounty, decides if the prize is worth the gas, and calls the tools. If something fails, it reads the error and decides what to do next. At the end it writes the summary.
  - Tools: list bounties, read a bounty, estimate cost, SAT crack, SAT attack, check answer, commit, reveal, finalize, withdraw.

The two use **separate wallets** (`SOLVER_PRIVATE_KEY` and `AGENT_PRIVATE_KEY`). The site can then show "LLM agent vs SAT baseline vs humans".

### What the LLM agent can and can't do
The LLM chooses. Code enforces the limits:
- **MiniSat does all the cracking** in both modes. The LLM never solves anything.
- **Never sees the answer.** The LLM never sees or types the answer or the salt. Code keeps them, and a test checks they never reach the LLM.
- **Checks before every send.** Commit is refused until `check_answer` has run the real chip on-chain and passed. Reveal checks the key on the arena's own challenge inputs first.
- **Spending cap** (`AGENT_MAX_SPEND`, in OKB). Each transaction's gas estimate must fit what's left of the cap, or nothing is sent.
- **Other limits:** `AGENT_MAX_TOOL_CALLS`, `AGENT_TIMEOUT_SECONDS` and `CRACK_TIMEOUT_SECONDS`.
- **This arena only:** `--bounty <id>` limits the run to one bounty.
- **Sending needs `--send`,** and on mainnet `--mainnet` too.
- **If the LLM fails** (no key, outage, a limit hit, or it stops calling tools), fixed code takes over:
  - It reveals a commit that is still waiting.
  - Or it runs the fixed-rule bot on the bounty the LLM was looking at.
  - The run log and the site say "finished by fixed code", so these wins aren't counted as the LLM's own.

### LLM provider
The provider is a setting in `solver/.env`:
- `LLM_PROVIDER`: default `gemini`
- `LLM_MODEL`: default `gemini-3.8-flash`, which is on Gemini's free tier
- `LLM_API_KEY`

Each provider is one small adapter in `src/llm.ts`, and only Gemini is built so far. Free-tier prompts may be used by Google to improve its products. The bot only sends public chain data: no keys, no salts, no answers.

## Honest notes
- **Hard chips may not fall.** The SPECK tier is meant to be hard. The bot gives up after `CRACK_TIMEOUT_SECONDS` and sends nothing.
- **Every answer is checked before it's sent.** Crackme answers are run through our simulator. Locked-chip keys are tested on 65,536 random inputs plus every input the attack used. Exact keys must be right on all of them. Approximate keys must be wrong on fewer than 1 in 4,096. Then the key is tested on the exact challenge inputs the arena will use. If any check fails, the bot doesn't reveal.
- **MiniSat memory:** the SAT attack runs MiniSat with 512 MB (`SAT_MEMORY_MB`). The package's build is fixed at 64 MB, so we raise it in memory when loading; `node_modules` is not changed.
- **The bot only attacks DECAP bounties.** It reads only from the arena address you give it.

## Commands
```
npm install
npm test                                   # attacks, LLM adapter, full bot and agent runs on a local anvil chain
npm run bot -- solve <bountyId>            # crack only, sends nothing
npm run bot -- declare "<link>" --send     # label the bot wallet AI_DECLARED (once)
npm run bot -- run <bountyId> --send       # crack, commit, reveal, finalize, withdraw
npm run bot -- declare "<link>" --send --agent   # label the agent wallet AI_DECLARED (once)
npm run bot -- agent                       # LLM agent, dry run: reads and cracks, sends nothing
npm run bot -- agent --send [--bounty <id>]   # LLM agent, real run
```
On X Layer mainnet, sending also needs `--mainnet`. Settings live in `solver/.env` (copy `.env.example`).

## Run logs
Every run writes `runs/bounty-<id>-chain<id>-<time>.json` and `.md`:
- each step, with transaction hashes and gas,
- the solver's stats,
- the plain-words explanation.

The salt is saved before committing, so a crash can't lose the reveal.

## Measured (this laptop, 2026-12-04)
- Crackme, 8 to 64 bits: cracked in under 0.02 s each. The 32-bit one has 567 gates and 1,703 clauses. The bot finds the exact planted secret.
- Locked ALU, 8 / 16 / 32-bit keys: SAT attack plus an exhaustive check on all 262,144 inputs, under 0.7 s in total.
- Testbed results (RLL vs SARLock vs Anti-SAT) are in `docs/TESTBED.md`.

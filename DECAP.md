# DECAP — Project Brief for Claude Code

> **"Crack the chip. Own the chip."**
> A permanent arena where hardware-security schemes get attacked for real. Defenders put a locked chip up on X Layer with prize money. AI bots and human hackers race to crack it. Whoever cracks it first wins the money **and the chip**. Every chip gets a **strength score** the chain can prove: how much of its key had to be given away before it fell.

Read this whole file before writing code. Where it says **VERIFY**, check the real TapeOut / X Layer interface (docs, deployed bytecode, or the reference repos listed below) before relying on it. Do not invent ABIs or addresses.

---

## 1. Context

- **Hackathon:** OKX X Layer "TapeOut Accelerate" (Build X Series).
- **Deadline:** 7 Dec 2026, 23:59 UTC (00:59 on 8 Dec in Lagos, UTC+1). Aim to be submission-ready a day early.
- **Rule:** projects must build within the TapeOut ecosystem: use TapeOut circuits, contracts or on-chain data on X Layer, or run on X Layer DeWEB.
- **Prizes:** 100k USDT in total (1st 20k, 5 × 2nd 10k, 5 × 3rd 6k). Submitted through a Google Form (VERIFY the current link on the official page: https://web3.okx.com/xlayer/build-x-series). The demo video should be 3 minutes or less (VERIFY).
- **Judging (official, by X Layer + TapeOut team):**
  1. **User value and commercial potential:** real user needs, target market, long-term growth, sustainable operation.
  2. **Innovation:** originality in circuit design, product or UX, and the potential to **expand TapeOut into new use cases**.
  3. **Ecosystem integration:** effective use of TapeOut / X Layer capabilities.
  4. Product completeness / UX, and the demo.
- **Builder:** Maverick, a cybersecurity student in Nigeria. Solo. Claude Code writes the code; Maverick signs all mainnet transactions from his own wallet.

### Competitive landscape (why DECAP is different)
There are about 50+ public entries. Most fall into: "a circuit decides when money moves" (escrows, vaults, lending, agent wallets), circuit checkers/explorers (TapeLens, TruthTable, PinCheck, Netlist, Zhen, Traced, Circuit Passport), mining tools, games and AI. The closest neighbours:
- **Tapebook:** backers post a bond that a circuit matches its spec, and challengers win the bond on a mismatch.
- **PoD Underwrite:** an offline audit of mining circuits against 256 official test vectors.

Both answer *"does this circuit match its spec?"* for TapeOut insiders. **DECAP answers "who can break this chip, AI or human?"**, pays the winner automatically on-chain, hands over the chip itself, and produces a certification record. Nobody else is building the attack side or an AI-versus-human race. Keep that distinction sharp in the code, the UI and the docs.

**Prior-art check (4 Dec 2026, GitHub + web; not exhaustive, no official entry list found).** These angles are already taken, so don't drift into them:
- Neural networks as chips: **Cerebr** (NetLayerLabs/Cerebr), fully live on mainnet.
- Learn logic from one NAND: **Gate by Gate**.
- REF royalties and lineage: **Gatefold**, **Fundry**, **Traced**, the OCCC proposal (TapeOutProtocol/TAPs #102).
- REF dependency checks: **Netlist**, **PinCheck**.
- Export to real silicon (Tiny Tapeout GDS): **Forgeout**.
- Contests where sponsors post a circuit: **Fabrica** and **TapeGolf** (smallest circuit wins, not breaking one). Bot league: **NAND Arena**.

No match was found for bounties to *break* chips, an AI-vs-human race, or a strength score.

**Real-world demand (outside TapeOut).** Hardware-security contests already ask people to break locked chips: the **CSAW Logic Locking Conquest** (https://www.csaw.io/logic-locking) and **HeLLO: CTF**. They run once a year and are off-chain. DECAP is the permanent, on-chain, prize-backed version. Cite these as evidence that the problem is real. Never claim them as partners unless they agree in writing.

---

## 2. The product (two sides, one story)

**Inside TapeOut (for the judges):** *certification by survival.*
Any team whose app trusts a TapeOut chip with money can post that chip as a bounty. If it survives public attack, it gets a verifiable "survived X days, Y attempts, Z prize" record that their users can check. This is the "certification" link the TapeOut value chain is missing.

**Outside TapeOut (growth engine):** *a permanent testbed for hardware security, and a live AI-vs-human benchmark.*
- **Testbed:** logic locking hides a chip's real function behind a secret key. It's an active research field, and new schemes need someone to try breaking them. Today that happens in yearly student contests. DECAP runs it all year, with real prizes and the chain as an unbiased judge. A researcher can write: "Our scheme survived DECAP for 60 days, 400 attempts, $500 prize, strength score 27 bits."
- **Benchmark:** AI agents and humans race on **freshly generated** chips. The answers can't be found online (no contamination), and the chain does the grading (no gaming the grader). The public scoreboard shows AI vs. human results by season.
- Each round burns transistors and brings new users into TapeOut.

**First customers, in order:** (1) security learners and CTF players, (2) hardware-security researchers and contest organisers, (3) AI agent builders who need clean tests. "Certify every TapeOut app" is the **long-term** use, not the headline. Most TapeOut circuits are open rules with no secret to crack, so be honest about that.

**The one-line pitch:**
> DECAP is a permanent arena where hardware-security schemes get attacked for real. AI and human hackers race to crack chips on X Layer, and every chip gets a strength score the chain can prove. Crack the chip, own the chip.

### Revenue model (to describe, not to fake)
- A protocol fee on every bounty payout (e.g. 5%, configurable, shown in the UI). Example: a $500 sponsored round earns $25.
- Paid private rounds: a research team or AI lab gets fresh chips generated just for them.
- Sponsored seasons and prize pools.
Do **not** claim revenue or users that don't exist. Say "designed for" and "first sponsor: none yet" honestly.

---

## 3. TapeOut primitives we use (VERIFY all of these)

Known from public repos and docs. Confirm before building on them:
- **Chain:** X Layer mainnet, chain ID 196, gas in OKB. Public RPC e.g. `https://rpc.xlayer.tech` (VERIFY and keep a fallback).
- **Factory:** TapeOut factory on X Layer, reported as `0x1f09DAeFA827f02CBb40967cc91b259763760761` (VERIFY). Processors (CPUs) are created through it and have their own transistor price and cap.
- **Transistors:** NAND (and LATCH) are minted/bought on a processor, then burned when a circuit is taped out.
- **Netlist format:** TAP-02 records `NAND`, `LATCH`, `REF` (a REF reuses another circuit). VERIFY the encoding against a working decoder (see references).
- **Circuits** are NFTs. `eval(...)` runs a combinational circuit; `step(...)` advances a sequential one. VERIFY exact signatures, input/output bit packing, and gas behaviour.
- **Gas:** large circuits are expensive to `eval`. Overclock reports a 161K-gate eval at about 388M gas. **Keep every DECAP chip small enough that `eval` inside our claim transaction fits comfortably in one block.** Measure; don't guess.
- **Brain wallet:** a circuit can get its own ERC-6551 account through `opener.open` (reported fee about 0.08 OKB). The wallet follows the NFT. **Optional / stretch only** (see §6).
- **DeWEB:** static front-end hosting inside circuit containers, with on-chain content hashes. VERIFY the publishing process.

### Reference repos to study (read-only; don't copy blindly)
- `github.com/NetLayerLabs/Cerebr`: **best single reference for the real interfaces.** It's live on mainnet and documents createCPU, mint, tapeout, REF, eval/step, brain wallets (`opener.open`, `accountOf`), the drops contract, the circuit market, and `eval()` called from inside a transaction with a gas cap. It also lists X Layer quirks (e.g. `eth_call` sees a basefee of 0). See its `TAPEOUT.md`.
- `github.com/DavidQlla06/tapeescrow`: a contract consuming a taped-out circuit's evaluation.
- `github.com/mwihoti/pod-underwrite`: a TAP-02 decode/encode/simulate (`podx/netlist.py`), cost formula, X Layer RPC handling.
- `github.com/bunnyyxtan/zhen` and `github.com/hackcat29/PinCheck`: TAP-02 decoding, bit-sliced evaluation, cross-checking against on-chain `eval`.
- `github.com/defiprince-bit/traced`: a full index of X Layer circuits (processors, IDs, gate counts).
- `github.com/nice-bills/overclock`: real gas numbers for `eval`/`step`.
- Tapebook and TapeGolf: the closest mechanics (bonds, commit-reveal). Study them to stay clearly different.

---

## 4. System architecture

```
                ┌───────────────────────────────┐
   sponsor ───► │  DecapArena (Solidity, X Layer)│ ◄─── solver (human or AI bot)
  (prize+chip)  │  bounties · commit/reveal ·    │      commit → reveal
                │  on-chain verify via eval() ·  │
                │  payout + NFT handover ·       │
                │  survival records · labels     │
                └──────────────┬────────────────┘
                               │ eval()
                    ┌──────────▼───────────┐
                    │ TapeOut processor(s) │  ← our chips taped out here
                    └──────────────────────┘
   chip generators (TS) ─► netlists + reference models + test vectors
   solver bot (reference AI agent) ─► reads chip, cracks, commits/reveals
   web app (on DeWEB) ─► arena · chip viewer · attack lab · leaderboard · badges
   [stretch] TEE runner (Phala Cloud TDX) ─► hardware attestation for "Verified AI"
```

Suggested repo layout (adjust as needed):
```
/contracts      Foundry project: DecapArena + interfaces + tests (incl. fork tests)
/chips          TS: chip generators, TAP-02 encoder/decoder, simulator, vectors
/solver         reference solver bot (netlist → CNF → SAT, commit/reveal)
/web            front-end (static build, DeWEB-ready)
/tee            [stretch] Phala Cloud deployment + attestation verify script
/docs           JUDGING.md, CLAIMS.md, SECURITY.md, DEMO.md
```

---

## 5. Components and specs

### 5.1 Chip families (generators in `/chips`)
Every generator: `generate(seed, params) → { netlist (TAP-02), referenceModel, solution?, metadata }`.
Each one must have tests proving the netlist matches the reference model (exhaustive for small widths, many random vectors otherwise), and must match on-chain `eval` after tape-out.

1. **Crackme (easy):** outputs 1 only for a secret input. The secret is randomised per instance, and the logic is obfuscated (randomised gate restructuring, decoy logic) so it isn't a plain comparator. The answer is the secret input. *Solvable by SAT on purpose: it's the training tier and the live-demo tier.*
2. **Locked chip (medium, hardware-security "logic locking"):** a useful base function (e.g. an 8-bit ALU or adder) with XOR/XNOR key gates. The secret key K restores correct behaviour. An **oracle chip** (the unlocked version) is taped out as the reference. The answer is a key k. On-chain check: after commit, derive N challenge inputs from a later blockhash and require `locked(k, x_i) == oracle(x_i)` for all i (probabilistic; document this). Any functionally equivalent key is a valid win.
3. **Crunchy (hard, real cryptanalysis):** a round-reduced hash or cipher as a chip, e.g. reduced-round Keccak-f[200] preimage, or reduced-round SPECK32/64 key recovery from published plaintext/ciphertext pairs. The answer is a preimage or key; the contract evaluates the chip and compares with the stored target. **Pick the primitive and round count by measured gate count and `eval` gas**, not ambition. It may not be cracked during judging, and that's fine: it shows seriousness.

4. **Published locking schemes (the testbed seed set):** well-known logic-locking methods from the research literature, built as chips on the same base function, so their results can be compared side by side:
   - **Random logic locking (RLL / EPIC style):** the oldest method. It's known to fall fast to the SAT attack (Subramanyan et al., 2015).
   - **SARLock** and **Anti-SAT:** designed to resist the SAT attack.
   Read the original papers and match their constructions exactly. If we simplify one, name it "SARLock-style" and say what's different. Never claim a faithful build we didn't check. The expected result ("RLL cracked in seconds, SARLock held for hours") is the testbed's headline evidence, and it needs no outside users.
   **Measured (2026-12-04, see `docs/TESTBED.md`):** RLL fell to the exact SAT attack in 9 steps. SARLock and Anti-SAT held against it (about 2^16 steps needed). But an AppSAT-style approximate attack beat both in under a second, because the arena's random-sample check can't tell an almost-right key from the right one. Report this result, not the one we expected.

Every chip records: family, scheme (if any), params, seed commitment, key length, gate count, depth, processor, circuit ID, tape-out transaction, and the defender's address.

### 5.2 `DecapArena` contract
Core features (write clean, minimal, well-tested Solidity; Foundry):
- `createBounty(...)`: the sponsor sets the processor + circuit ID, the chip family / verification mode, targets (expected outputs / target hash / oracle circuit), the prize (native OKB; ERC-20 such as USDT0 optional), the deadline, and optionally deposits the **circuit NFT** for crack-to-own. Only accept processors registered by the official factory (VERIFY how to check).
- **Commit-reveal** against front-running: `commit(bountyId, keccak256(answer, salt, msg.sender))`, then `reveal(bountyId, answer, salt)` within a window after at least 1 block. Earliest valid commit wins; define tie-breaking clearly.
- **On-chain verification** via the processor's `eval` with a gas cap and strict decoding of outputs. Unexpected results revert or fail safely.
- **Payout:** prize minus the protocol fee to the solver; the circuit NFT transferred to the solver if it was deposited. Emit rich events.
- **Expiry:** after the deadline with no winner, the prize and NFT return to the sponsor, and a **SurvivalRecord** is written (bounty, circuit, prize, start, end, attempts/commits, label counts). Expose a view for badges.
- **Solver labels:** `HUMAN` (default) / `AI_DECLARED` (self-declared bot registry with a link to public code/logs) / `AI_VERIFIED` (stretch: hardware attestation). Labels never affect payouts, only the leaderboard.
- **Speed lane:** record `blocksToSolve = commitBlock − activationBlock` for each win, so fast automated cracks are visible. X Layer blocks are about 1 second, so this is precise.
- **Strength score (hint release):** at creation the defender commits to each key bit separately (`keccak256(bit_i, salt_i)` per bit, or a Merkle root over them). On a fixed schedule (e.g. one bit per day) the defender reveals the next bit and its salt, and the contract checks it against the commitment. The score is **how many bits were still hidden when the chip fell** (or "survived with all N bits hidden"). Rules to get right and test:
  - A missed reveal is public and counts against the defender: the chip is marked "hints stopped", and its score is capped at the last honest state.
  - Revealed bits are public, so solvers use them. That's the point.
  - Bounties can opt out of hints (plain survival mode).
  - Only key-based families use hints (locked chip, published schemes). For crackme, the "key" is the secret input.
- **Defenders:** anyone can post their own locked chip as a defender. Track each defender's record (chips posted, days survived, best strength score). Later, a share of attack-side fees can go to surviving defenders. Describe that as a design until it's built.
- **Seasons:** bounties can belong to a season (ID, start and end). Season stats (AI vs human cracks, fastest crack, strongest survivor) are read from events.
- Pull-payment or reentrancy-safe transfers, no admin keys over user funds, fee and fee-recipient set at deploy (or bounded), events for everything the UI needs.
- **Tests:** unit tests with a mock processor that runs real netlists through our simulator, **plus fork tests against X Layer mainnet** with the real processor. Cover front-running, wrong answers, expiry/refund, double claims, NFT handover, gas caps, hint reveals (wrong bit, wrong salt, early, late, missed), strength-score maths, and season stats.

### 5.3 Reference solver bot (`/solver`)
- Reads a bounty and the chip netlist from chain (VERIFY how to read the netlist: processor view or tape-out transaction calldata), decodes TAP-02, and builds a CNF (Tseitin; 3 clauses per NAND). For crackme it solves `output == 1`; for the locked chip it runs a SAT attack against the oracle.
- Uses a real SAT solver (e.g. kissat/minisat binaries, PySAT, or a WASM solver).
- **Built (step 5):** the strategy is a fixed rule by bounty mode. An LLM (Gemini by default) only writes the plain-words explanation in the run log, and falls back to a template if no key is set.
- **Built (step 8):** an LLM agent mode (`npm run bot -- agent`), where the LLM drives the tools and the fixed-rule bot stays as the "SAT baseline". Be honest in docs: the SAT solver does the cracking, and the LLM drives the tools.
- Commits and reveals from its **own wallet**, and registers as `AI_DECLARED` with a public log. Keys via `.env` only.
- Produces a run log (JSON + Markdown) that the web app can display.

### 5.4 Web app (`/web`, deploy to X Layer DeWEB)
- **Arena:** open bounties, prize, deadline, family, attempts, status.
- **Chip page:** gate count/depth, a netlist visualisation, **live `eval` against X Layer** (try any input, see the output), and history.
- **Attack lab:** in-browser simulation; for easy chips an in-browser SAT attack ("watch it crack in seconds"); commit/reveal flow with an injected wallet (OKX Wallet / EIP-1193).
- **Leaderboard:** solvers by label (Human / AI declared / AI verified), solve times, wins. A season scoreboard: "AI agents 14 cracks, humans 9, fastest 41 seconds." Defenders' records too.
- **Testbed page:** the published schemes side by side: scheme, key length, strength score, time to crack, who cracked it, with tx links. This is the research-style results table.
- **Certification:** a "survived attack" badge (SVG) + JSON per circuit, readable straight from contract state, showing the strength score.
- **Live counters:** real players, wallets, cracks and transistors burned, all read from the chain. Never typed in by hand.
- **Post a bounty:** the flow for teams to list their own chip.
- Static build, no secrets in the front-end, works without a wallet for browsing. Clear, fast and honest: no fake numbers, and label every mock.

### 5.5 Stretch: hardware-verified AI (`/tee`)
Only after the core is complete and deployed.
- Run the solver bot inside an **Intel TDX** confidential VM on **Phala Cloud** (smallest instance; the user has ~$5 of credit; **stop the instance when idle**).
- Put `keccak256(bountyId, answerCommitment, agentAddress, codeHash)` into the attestation report data. The bot's only inputs are chain data, so no human can feed it hints.
- Verify the quote: on-chain if an Automata DCAP verifier exists on X Layer (VERIFY); otherwise verify off-chain with a published script and record the result on-chain, clearly labelled as off-chain verification.
- Promote the solver to `AI_VERIFIED`. If this doesn't fit in time, document the design as the next step instead.

### 5.6 Stretch: crack-to-own with the chip's own wallet
Put the prize inside the circuit's ERC-6551 brain wallet; the arena holds the NFT and transfers it to the winner, so the chip and its treasure move together. Costs about 0.08 OKB per chip, so do it for **one flagship chip** at most, only if the budget allows, and only after checking the ERC-6551 behaviour carefully (e.g. draining before transfer, and who controls the account while the arena holds the NFT).

---

## 6. Build order (by dependency, not by day)

Do these in order. Don't start the next phase while the current one is broken.

1. **Verify the ground truth.** Confirm the factory/processor ABIs, TAP-02 encoding, `eval` signature and bit packing, how to read a netlist, gas per gate, transistor pricing, DeWEB publishing, and whether a testnet exists. Start from Cerebr's `TAPEOUT.md`, then check each point against the chain. Write findings to `docs/TAPEOUT_NOTES.md`.
2. **Chip toolchain.** TAP-02 encoder/decoder + simulator, cross-checked against real on-chain circuits. Then the generators (crackme, locked chip, crunchy) with reference models and tests. Measure gate counts and estimated gas.
3. **Contract.** `DecapArena` with full tests (mock + mainnet fork), including commit-reveal, payout, NFT handover, expiry, labels, speed lane, and **strength-score hint release** and **defender records** (§5.2).
4. **Go live (needs Maverick's wallet).** Create our processor with a low transistor price, mint, tape out the chips, deploy `DecapArena`, create the seed bounties (tiny prizes). Record every address, circuit ID and tx hash in `docs/DEPLOYMENTS.md`.
5. **Solver bot.** Crack the easy chip on mainnet end to end (commit → reveal → payout → NFT handover). Save the run log. This is the demo's core moment.
6. **Testbed seed set.** Build RLL, SARLock and Anti-SAT chips (§5.1 item 4), tape them out with hint release on, and run the bot against each. Publish the results table.
7. **Web app.** Arena, chip page with live eval, attack lab, leaderboard + season scoreboard, testbed page, badges with strength score, live counters, post-bounty / defender flow. Publish to DeWEB (keep a normal web host as a backup link).
   - *Status 2026-12-04:* built and tested in a browser on a local test chain (`web/`). Every page works, including the in-browser solver, wallet commit and reveal, finalize, and posting a bounty. Waiting on go-live (step 4) for the mainnet config, then the DeWEB upload.
8. **LLM agent mode for the solver bot.** An LLM runs the bot's loop through tool calls:
   - It picks which open bounty to attack.
   - It decides if it's worth it (prize vs gas vs likely solve time).
   - It calls the tools: read bounty, SAT crack, SAT attack, check, commit, reveal, finalize.
   - It handles failures and explains the run.

   Code keeps the hard limits: this arena only, every answer checked before it's sent, a spending cap, `--mainnet` required, and the time limit. MiniSat still does all the cracking.

   The provider is a setting in `solver/.env` (`LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY`), with one small adapter per provider. Start with Gemini (free tier) and add others only when needed. If the LLM fails, the current fixed-rule bot takes over. That bot also stays on the leaderboard as the "SAT baseline". Label the two separately, so the story reads "LLM agent vs SAT baseline vs humans".
   - *Status 2026-12-04:* built (`solver/src/agent.ts`, `solver/src/llm.ts`).
     - Tested on a local chain with a scripted fake LLM: a full win, every hard limit, a dry run, the LLM failing before and after a commit, and no key at all.
     - The Gemini adapter was tested against a fake server.
     - Default model is `gemini-3.8-flash`, because `gemini-2.5-flash` was shut down on 1 Dec 2026.
     - Not yet run with a real Gemini key: that needs Maverick's free key in `solver/.env`.
9. **Stretch features:** hardware-verified AI (§5.5) and crack-to-own with the chip's own wallet (§5.6).
10. **Submission package.** README, docs, demo script, video, form answers.
11. **Real players (last).** Only once everything above is live and working. Small, honest outreach (§9a). Update the live counters and `docs/CLAIMS.md` with whatever actually happens.

**Cut order if time runs short** (cut from the top first): real-player outreach → crack-to-own brain wallet → hardware-verified AI → LLM agent mode (the fixed-rule bot still runs) → crunchy tier (keep it as a documented design) → defender fee sharing (keep defender records) → post-a-bounty UI polish. **Never cut:** a working contract on mainnet, at least one live crack, honest docs and the demo video.

---

## 7. Budget and wallet rules
- Total on-chain budget is about **0.3 OKB** plus tiny seed prizes ($1–3 each). Prefer our own processor with a very low transistor price. Estimate the cost of every transaction before asking Maverick to sign.
- **Never** put private keys in code, commits, logs or the front-end. Use `.env` (git-ignored). Maverick signs mainnet deploys and tape-outs himself.
- Unclaimed prizes must be refundable at expiry, so seed money comes back unless someone actually cracks a chip.

---

## 8. Ethics and honesty rules (non-negotiable)
- **Never exploit third-party circuits or contracts.** Read-only analysis of other teams' public guard circuits is fine. If a real flaw is found, write it up privately and tell that team (responsible disclosure). Feature it publicly only with their permission.
- The solver bot only attacks chips posted as DECAP bounties.
- No fake users, fake revenue, fake partners or invented numbers. Keep a `docs/CLAIMS.md` listing every claim in the README with its evidence (tx hash, test, link). Label every mock as a mock.
- State the limits plainly: AI labels are self-declared unless hardware-verified; locked-chip verification is probabilistic; the crunchy tier may stay uncracked; the strength score depends on the defender revealing hints on time; most real TapeOut app circuits have no secret to crack.
- Published schemes must match their papers, or be labelled "-style" with the differences listed.
- Cite CSAW / HeLLO as evidence of demand, never as partners, unless they agree in writing.
- Not legal advice: prize contests can be regulated in some countries. Keep bounties framed as skill-based security challenges.

---

## 9. Submission deliverables (definition of done)
- [ ] Public GitHub repo with a clear README: one-line pitch, problem, how it works, the TapeOut features used, addresses/IDs, how to run, honest limits.
- [ ] `docs/JUDGING.md` mapping DECAP to each judging criterion, with links to proof.
- [ ] `DecapArena` deployed on X Layer mainnet; at least 3 chips taped out (crackme, locked + oracle, crunchy if it fits); seed bounties live.
- [ ] At least one **real on-chain crack** by the reference AI bot (commit/reveal/payout/NFT handover tx hashes).
- [ ] Testbed results table: RLL, SARLock and Anti-SAT chips live, with strength scores and bot results (tx links).
- [ ] Web app live (DeWEB + backup link), usable without a wallet for browsing.
- [ ] Demo video, 3 minutes or less. Suggested arc: hook ("Every app here trusts a chip with money. Who checks the chip?") → live chip → AI bot cracks it → prize and chip move on-chain → survival badge → leaderboard → business model.
- [ ] Form answers drafted: processor/circuit addresses, ecosystem usage, users, revenue model, why users pay and stay.
- [ ] A short X post draft tagging X Layer and TapeOut.
- [ ] (Last, optional) Real-player numbers from the chain, if any, linked in `docs/CLAIMS.md`.

### 9a. Real players (do last; optional)
Only after the product is live. Code can't do this part. It's small by design:
- **Claude prepares:** an X post, a WhatsApp/Telegram group message, and a short note to a lecturer or club lead. Also an easy "play" page, starter chips for beginners, and (if the budget allows) a tiny gas drop for the first players.
- **Maverick does (about 1 hour):** send the message to 2–3 groups he's already in (classmates, a cybersecurity club, a CTF/dev group); ask one person in security to try it and post about it; optionally email one lecturer or CTF organiser (e.g. CSAW).
- **Realistic target:** 10–20 people trying it is good, and 3–5 real outside wallets is still honest evidence. If nobody comes, the testbed results carry the project.

---

## 10. Working style for Claude Code
- Ask Maverick before any action that spends money or touches mainnet. Show the exact command, what it does and the estimated cost.
- Prefer small, verifiable steps; run tests after each change; keep `docs/TAPEOUT_NOTES.md` and `docs/DEPLOYMENTS.md` up to date as the single source of truth.
- When an interface is uncertain, check it against the chain or a reference repo, then write down what you found.
- Explain things to Maverick in plain, simple language. He prefers short, direct answers.

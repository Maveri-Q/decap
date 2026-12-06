# Testbed: published logic-locking schemes, attacked for real

Three locking schemes from the research literature sit on the same base circuit, an 8-bit ALU with 18 data inputs and 9 outputs. They're attacked by the same bot, so the results compare like for like.

**Status (2026-12-04):** built and tested locally, and on a copy of X Layer mainnet with the real TapeOut contracts. Mainnet tape-outs and bounties with hint release come at go-live. Their links will be added here then. Every number below is a local measurement on one laptop.

## Results

| Chip | Key bits | Gates | Exact SAT attack | Approximate attack (AppSAT-style) | Wrong inputs with that key |
|---|---|---|---|---|---|
| RLL (random XOR/XNOR key gates) | 32 | ~350 | **Cracked**: 9 DIPs, under 1 s | Same result (ends exact) | 0 of 262,144 |
| SARLock + RLL | 16 + 16 | 499 | **Held**: not finished after 10 min (needs ~2^16 DIPs) | **Cracked**: 24 DIPs + 6,000 random checks, 0.6 s | 4 of 262,144 |
| Anti-SAT (type-0) + RLL | 16 + 32 | 506 | **Held**: not finished after 10 min (needs ≥ 2^16 DIPs) | **Cracked**: 16 DIPs + 4,000 random checks, 0.3 s | 2 of 262,144 |

A DIP ("distinguishing input pattern") is one step of the SAT attack: an input that tells two remaining keys apart.

How the exact attack scales, with an 8-bit RLL part and a small block:

| Block size | 2 | 4 | 6 | 8 | 10 |
|---|---|---|---|---|---|
| SARLock DIPs | 5 | 18 | 65 | 256 | out of solver memory |
| Anti-SAT DIPs | 7 | 20 | 65 | 257 | not run |

The step count roughly doubles with each extra key bit, as both papers predict. Tests check the papers' lower bounds (2^m − 1 for SARLock, 2^n for Anti-SAT) at sizes 4 and 6.

## What this means

- **RLL falls fast to the SAT attack**, as Subramanyan et al. (2015) showed.
- **SARLock and Anti-SAT hold against the exact SAT attack**, as their papers claim.
- **They don't hold in this arena.** Each wrong key breaks only a handful of inputs (4 or fewer of 262,144). The arena checks a key on up to 64 random challenge inputs, so a key that's "almost right" passes. This is the weakness that approximate attacks exploit: AppSAT (Shamsi et al., HOST 2017) and Double DIP (Shen & Zhou, GLSVLSI 2017). Our bot does a simplified AppSAT-style attack and wins in under a second.
- **That's the honest headline.** Our earlier plan expected "SARLock held for hours". It does hold against the plain SAT attack. But any test that samples random inputs, like this arena's, can't tell its key from an almost-right one. The arena's check is probabilistic by design (§5.2), and this testbed shows the cost of that.

## How each chip is built, and differences from the papers

**RLL** (`chips/src/gen/locked.ts`)
- Random XOR or XNOR key gates on random internal wires, sometimes followed by an inverter. The gate type then doesn't give the key bit away (this is the footnote's "+ inverters" variant from the Anti-SAT paper, citing Rajendran et al.).
- Source: EPIC (Roy, Koushanfar & Markov, DATE 2008) puts XOR gates on wires and inverters, depending on the key bit.
- Difference: EPIC's chip IDs and public-key activation are left out. Only the combinational locking is built.

**SARLock + RLL** (`chips/src/gen/testbed.ts`)
- Two keys: K1 for the RLL part and K2 for the SARLock part. Scramble S = K2 XOR K1 (bit by bit).
- `flip = (first 16 inputs == S) AND NOT (S == S*)`, where S* is the correct scrambled value, hard-coded as the mask.
- `flip` is XORed into one randomly chosen output.
- Source: Yasin, Mazumdar, Rajendran & Sinanoglu, HOST 2016. **We couldn't download the original paper.** The construction follows the description in Shen & Zhou, "Double DIP", §2.2: compare inputs with scrambled K1/K2, XOR as the example scramble, mask the correct key.
- Treat this build as SARLock as described in Double DIP §2.2, until it's checked against the original paper.

**Anti-SAT, type-0, + RLL** (`chips/src/gen/testbed.ts`)
- The block (paper §III-A): `Y = g(X ⊕ Kl1) AND NOT g(X ⊕ Kl2)`, with g = AND over n = 16 inputs (on-set p = 1). Key gates are XOR or XNOR with optional inverters, as in the paper's footnote 1.
- Correct keys (§III-A2): any key with `Kl1 ⊕ c1 = Kl2 ⊕ c2`, where c1 and c2 are the hidden gate-type masks. That's 2^16 correct block keys. A test checks random ones.
- Placement (§III-C): X = 16 primary inputs. Y is XORed into a wire picked at random from the top 30% by observability, measured by simulation.
- Source: Xie & Srivastava, "Anti-SAT: Mitigating SAT Attack on Logic Locking" (IEEE TCAD journal version of CHES 2016). Read directly.
- Differences:
  - The paper locks the base circuit with SLL. We use RLL (§III-D asks for "conventional" locking; SLL is their choice).
  - The paper's §IV obfuscation, against removal attacks, is **not** built.

## Known limits
- **Structural attacks are out of scope.** SARLock's hard-coded mask and an unobfuscated Anti-SAT block can be found and removed by reading the netlist (the removal and bypass attacks named in the papers). Our bot only does SAT-based attacks.
- **The exact-attack limit is partly our solver.** Our MiniSat runs with 512 MB. A native solver would get further, but the 2^16 step count is the real wall.
- **Our approximate attack is simplified.** It's AppSAT-style, not a faithful AppSAT: every 8 DIPs it checks a candidate key on 2,000 random inputs, learns from up to 4 wrong ones, and stops after 2 clean rounds.

## Where it's tested
- `chips/test/testbed.test.ts`:
  - each planted key restores the ALU on all 2^18 inputs,
  - a wrong SARLock key breaks exactly one compared-input pattern (4 inputs) on one output,
  - a wrong RLL key breaks many inputs,
  - Anti-SAT accepts every key in the correct class,
  - a wrong Anti-SAT block key breaks at most 4 inputs.
- `solver/test/attacks.test.ts`: the DIP lower bounds, and approximate keys wrong on at most 8 of 262,144 inputs.
- `solver/test/e2e.test.ts`: the bot wins SARLock and Anti-SAT bounties on a local chain, with the key passing all 16 on-chain challenges.
- `contracts/test/XLayerFork.t.sol` (`test_fork_testbedChipsOnRealProcessor`): both chips taped out on the real TapeOut processor (fork). Tape-out gas: 1.64M (SARLock), 1.66M (Anti-SAT). The real eval matches the oracle with the planted key.

## Sources
- Subramanyan, Ray & Malik, "Evaluating the security of logic encryption algorithms", HOST 2015 (the SAT attack).
- Roy, Koushanfar & Markov, "EPIC: Ending Piracy of Integrated Circuits", DATE 2008.
- Yasin, Mazumdar, Rajendran & Sinanoglu, "SARLock: SAT attack resistant logic locking", HOST 2016 (via Double DIP §2.2).
- Xie & Srivastava, "Mitigating SAT Attack on Logic Locking", CHES 2016 / "Anti-SAT", IEEE TCAD.
- Shen & Zhou, "Double DIP: Re-Evaluating Security of Logic Encryption Algorithms", GLSVLSI 2017.
- Shamsi et al., "AppSAT: Approximately Deobfuscating Integrated Circuits", HOST 2017 (not read in full for this build; cited for the idea).

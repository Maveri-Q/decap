# DECAP chips

The chip toolchain: a TAP-02 netlist encoder/decoder, a simulator, a NAND circuit builder, and the chip generators.

```
npm install
npm test              # unit tests (offline)
npm run test:chain    # cross-check against X Layer mainnet (read-only, ~3 min)
npm run report        # gate counts and gas estimates
```

On Windows PowerShell, run the chain test with `$env:DECAP_CHAIN_TESTS='1'; npx vitest run test/chain.test.ts`.

## What's here

| File | What it does |
|---|---|
| `src/netlist.ts` | TAP-02 encode/decode, the well-formedness check (same revert reasons as `tapeout`), the one-beat evaluator, packed `eval`/`step`, REF flattening, and fast evaluators (bit-sliced, 32 cases at once) |
| `src/chain.ts` | Read-only X Layer access: `netlist`, `circuitInfo`, `eval`, `nextId`, with retries and REF closure loading |
| `src/builder.ts` | NAND builder with constant folding, structural hashing, dead-gate removal and random gate order |
| `src/gen/crackme.ts` | Easy tier: 1 for exactly one secret input, hidden behind a random invertible GF(2) mixing layer plus decoy logic |
| `src/gen/locked.ts` | Medium tier: random logic locking (EPIC-style XOR/XNOR key gates) on an 8-bit ALU, plus the unlocked oracle |
| `src/gen/speck.ts` | Hard tier: round-reduced SPECK32/64 key recovery from two known plaintext/ciphertext pairs |

Every generator is `generate(seed, params) → { netlist, model, solution, metadata }`. The same seed always gives the same chip. Real bounties use a fresh secret seed (`newSeed()`), and publish only `keccak256(seed)` until the bounty ends.

## How it's tested (58 tests)

- **Official TAP-02 vectors** (SHA-256 matches the one published in TAP-02): every valid netlist (truth tables and LATCH/REF beats), every ill-formed netlist, and every packing edge case.
- **Against the real chain** (opt-in): 40 circuits on X Layer re-encode byte for byte, their gate counts match `circuitInfo`, and 132 random `eval` calls on 22 combinational circuits (2 with REF) gave identical outputs. Last run: 2026-12-04.
- **Crackme:** exhaustive at 16 bits (exactly one input of 65,536 gives 1), and at 32 bits every single-bit flip plus 20,000 random inputs.
- **Locked chip:** the oracle matches the ALU model on all 262,144 inputs; the right key restores it on all inputs; every single-bit key error and 50 random wrong keys break it.
- **SPECK:** the model and the NAND circuit both match the official SPECK32/64 test vector at the full 22 rounds; the circuit matches the model for 300 random keys.

## Measured sizes (2026-12-04)

Gas is estimated as 52k + 2.4k per gate for `eval`, fitted to X Layer measurements (590 gates → 1.41M gas measured). Check with `eth_estimateGas` on a fork before going live. Tape-out cost = 0.0013 OKB fee + gas at 0.02 gwei.

| Chip | Inputs | Gates | Depth | eval gas (est.) | Tape-out cost (OKB) |
|---|---|---|---|---|---|
| crackme, 32-bit | 32 | 559 | 75 | 1.39M | 0.00134 |
| crackme, 64-bit | 64 | 1,158 | 93 | 2.83M | 0.00137 |
| oracle ALU8 | 18 | 196 | 25 | 0.52M | 0.00132 |
| locked ALU8, 16-bit key | 34 | 278 | 53 | 0.72M | 0.00132 |
| locked ALU8, 32-bit key | 50 | 355 | 53 | 0.90M | 0.00133 |
| SPECK32/64, 7 rounds | 64 | 4,577 | 171 | 11.0M | 0.00157 |
| SPECK32/64, 12 rounds | 64 | 8,283 | 286 | 19.9M | 0.00179 |
| SPECK32/64, 22 rounds (full) | 64 | 15,685 | 516 | 37.7M | 0.00221 |

The X Layer block gas limit is 210M, so every row fits in one claim transaction. A locked-chip claim runs `eval` twice per challenge (locked + oracle): 16 challenges ≈ 16 × 1.4M ≈ 23M gas.

## Honest limits

- Crackme is meant to be cracked: SAT or Gaussian elimination breaks it in seconds. It's the training and demo tier.
- RLL locking is known to fall to the SAT attack (Subramanyan et al., HOST 2015). It's the testbed's baseline.
- SPECK round counts are chosen by size and gas, not by a security proof. Reduced-round SPECK has published attacks.

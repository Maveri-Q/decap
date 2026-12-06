# TapeOut on X Layer: verified notes for DECAP

Single source of truth for the TapeOut / X Layer interface. Every fact has a source:
- **[chain]**: read by us, read-only (`eth_call` / `eth_estimateGas` / `eth_getStorageAt`) against `https://rpc.xlayer.tech` on **2026-12-04**, around block **77,604,856**. Nothing was signed or sent.
- **[TAP-02] / [TAP-10]**: official specs in `github.com/TapeOutProtocol/TAPs` (both still *Draft*).
- **[Cerebr]**: `github.com/NetLayerLabs/Cerebr/TAPEOUT.md`, fork-verified by that team in Oct 2026. Not yet re-checked by us unless also marked [chain].

Fees can be changed by TapeOut's owner at any time. **Always read fees live before quoting a cost.**

## 1. Network

| Item | Value | Source |
|---|---|---|
| Chain ID | 196 (X Layer mainnet) | [chain] |
| RPC | `https://rpc.xlayer.tech` works. `https://xlayerrpc.okx.com` did not answer on 2026-12-04. Keep a fallback list and retry: we saw occasional timeouts. | [chain] |
| Block gas limit | 210,000,000 | [chain] |
| Gas price | ~0.02 gwei | [chain] |
| Block time | ~1 second | [Cerebr] |
| `eth_getLogs` range cap | 100 blocks on the public RPC, so read state by id instead of scanning logs | [Cerebr] |
| Testnet | **None for TapeOut.** Rehearse on a local fork (`anvil --fork-url https://rpc.xlayer.tech --chain-id 196`). | [Cerebr], other builders |

## 2. Contracts

| What | Address | Source |
|---|---|---|
| Processor factory (UUPS proxy) | `0x1f09DAeFA827f02CBb40967cc91b259763760761` | [chain] |
| Factory implementation, **now** | `0x336e9f0f4c3fee7c8c803377e4dea00293f4ae2a` | [chain] |
| Factory owner | `0xB3D85b42A045c1A88D800CAD0F55d2566a4D3138` | [chain] |
| Factory sealed? | **No** (`isSealed() = 0`) | [chain] |
| Circuit beacon | `0xf70d1ed4f62CF3780157B0b421b7E2F45bD0991C`; implementation `0x977f217887E085D298Cb3819cDAD5A0ee35F29B2` (unchanged since TAP-10) | [chain] |
| Container opener (brain wallets) | `0x536adD8F30f03b69f6fbF29d425A816A0dC50106` | [chain] |
| ERC-6551 registry | `0x000000006551c19487814612e58FE06813775758` | [TAP-10] |
| SiteRegistry (DeWEB files) | `0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6`; implementation `0xa85c…a45f` (matches TAP-10) | [chain] |
| DomainBinding (DeWEB activation) | `0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9`; implementation `0x5ebf…47Df` (matches TAP-10) | [chain] |
| Circuit market | `0xd89f358c48a7B632c9845af2a02A32eB90DD75DB` | [Cerebr] |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` | [Cerebr] |

**Important change since Cerebr and TAP-10:** the factory implementation was **upgraded** (it was `0x7495…d17b`). **Fork test (2026-12-04) found that the new code charges in BEM, not OKB.** `createCPU` and `mint` are now non-payable (sending any OKB reverts) and pull BEM with `transferFrom`. You must `approve` first. BEM on X Layer is `0x60e62Efa9405d6873C5deaBD4E6CC91c25363952` (8 decimals), and it is owned by the TapeOut owner. `tapeout` still takes OKB.

Processors registered: **481** (`cpuCount()`). `isCPU()` is keyed by the **circuits** address, not the transistors address. [chain]

## 3. Fees (live values, 2026-12-04)

| Action | Cost | Source |
|---|---|---|
| `createCPU` (`deployFee`) | **0.1 BEM** (1e7 units, 8 decimals), pulled via `transferFrom` to `0x571d…aF15`. The call is non-payable. Approve the factory first. | [chain, fork] |
| Protocol fee per mint call, for **new** CPUs | **0.01 BEM** (1e6 units), plus `amount × mintPrice` in BEM. `mint` is non-payable. Approve the transistors contract first. The newest live CPU sets `mintPrice` = 0, and our fork test does the same. | [chain, fork] |
| Our transistor price | We set it at `createCPU`. It comes back to us via `withdraw()`. | [Cerebr] |
| `tapeout` (`TAPEOUT_FEE`) | **0.0013 OKB, exact value** (more or less reverts) | [chain] |
| Open a brain wallet (`opener.FEE`) | **0.08 OKB** (excess refunded; anyone may pay for any circuit) | [chain], [Cerebr] |
| Brain wallet `execute` | 0.0013 OKB per call (`executeBatch` 0.0033) | [Cerebr] |
| DeWEB `monthlyFee` | **0 OKB** on X Layer today | [chain] |
| Gas | negligible: a 10,000-gate tape-out ≈ 29M gas ≈ 0.0006 OKB | [Cerebr] |

**DECAP budget estimate:** processor 0.1 BEM, mints 0.01 BEM each (≈0.2 BEM for ~8 chips; **we need to get BEM on X Layer**), ~8 chips × 0.0013 = **~0.01 OKB**. Optional: DeWEB container 0.08, one flagship brain wallet 0.08. Total ≈ **0.18 OKB** plus seed prizes. That's within the 0.3 OKB budget.

## 4. Netlist format (TAP-02), confirmed on X Layer

- Records, no header, all integers **big-endian**:
  - `0x00` NAND `a:u24 b:u24` (7 bytes)
  - `0x01` LATCH `d:u24` (4 bytes)
  - `0x02` REF `cpu:20B id:u64 nIns:u8 nOuts:u8 ins:u24×nIns` (31 + 3·nIns bytes)
- Signals: 0 = const 0, 1 = const 1, inputs at `2 … 2+nIn−1`, then each element's outputs in record order.
- NAND/REF inputs must point **backwards**. A LATCH `d` may point forward (that's how feedback works).
- **Outputs are the last `nOut` signals produced by elements.** They can never be inputs or constants.
- **[chain] check:** we decoded Cerebr circuit #4 (XOR, 6 NAND, 42 bytes) with this format, simulated it locally, and compared with on-chain `eval` on all 4 inputs: **4/4 identical**.
- The reference Python decoder/evaluator is `assets/tap-02/reference.py` in the TAPs repo, with test vectors in `assets/tap-02/vectors.json`. **Use those vectors in our tests.**

## 5. Processor (circuits contract) interface

| Function | Notes | Source |
|---|---|---|
| `tapeout(bytes nl, uint32 nIn, uint32 nOut) payable returns (uint256 id)` | value = `TAPEOUT_FEE` exactly. Burns 1 NAND per NAND record and 1 LATCH per LATCH record; **REF burns nothing**. Mints the circuit NFT to the caller. | [TAP-02], [Cerebr] |
| `netlist(uint256 id) → bytes` | The exact submitted bytes. **The solver reads chips from here.** | [chain] |
| `circuitInfo(uint256 id) → (nIn, nOut, nState, gateCount)` | gateCount is flattened through REFs. Reverts `no circuit` for a missing id. | [chain] |
| `eval(uint256 id, bytes inputs) → bytes` | Combinational only; reverts `has latch: use step` otherwise. | [TAP-02], [chain] |
| `step(uint256 id, bytes state, bytes inputs) → (bytes, bytes)` | Sequential. | [TAP-02] |
| `nextId()` | **Returns the LAST assigned id (= circuit count), not the next one.** On Cerebr, `nextId() = 38`, #38 exists and #39 reverts. TAP-02's wording ("the id the next circuit will get") is wrong for X Layer. Ids start at 1. | [chain] |
| `TAPEOUT_FEE()`, `transistors()`, `ownerOf`, ERC-721 transfers | `tokenURI` returns "" (no on-chain metadata). | [chain], [Cerebr] |

**Bit packing:** inputs, outputs and state are LSB-first per byte: bit i = `(byte[i>>3] >> (i&7)) & 1`. Missing input bytes read as 0, and extra bytes are ignored. Outputs are exactly `ceil(nOut/8)` bytes. [TAP-02], confirmed by our XOR test [chain]

## 6. Transistors (ERC-1155, one per processor)

- `NAND() = 0`, `LATCH() = 1`. [chain]
- Old CPUs (Cerebr): `mint(id, amount) payable` needs `msg.value ≥ amount·mintPrice + protocolFee`, and any excess is stranded. **New CPUs: `mint` is non-payable and pulls `amount·mintPrice + protocolFee` in BEM.** [Cerebr], [fork]
- NAND and LATCH share one `supplyCap`. The TapeOut app only lists a processor with `supplyCap ≥ 10,000` and `minted ≥ 1`. [Cerebr]
- The creator collects mint revenue with `withdraw()`. [Cerebr]

## 7. eval gas (measured) and what it means for DECAP

| Circuit | Gates | `eth_estimateGas` for `eval` | Source |
|---|---|---|---|
| Cerebr #4 (XOR) | 6 | 60,349 | [chain] |
| Cerebr #5 (XOR via 3 REFs) | 6 flattened | 180,937 (REFs cost extra) | [chain] |
| Cerebr #16 (tic-tac-toe net) | 590 | 1,405,707 | [chain] |
| 10,000-gate circuit | 10,000 | ~23.2M | [Cerebr] |

Rule of thumb: **about 50k + 2.3–2.5k gas per gate**, plus ~40k per REF level. Calling `eval` from inside our contract adds the external-call cost on top.

For DECAP:
- Crackme / locked chips (a few hundred to a few thousand gates): **0.5M–8M gas per check**. That's fine inside a claim transaction.
- The locked-chip check runs `eval` N times (e.g. 8–16 challenges): keep chips under ~2,000 gates, or N small, so a claim stays under ~50M gas.
- Crunchy tier: even 20,000 gates ≈ 50M gas fits in a 210M block. Measure the real chip before deciding.
- **Always pass a gas cap** when our contract calls `eval`, and decode the output length strictly.

## 8. Brain wallets (ERC-6551 containers)

- `opener.accountOf(circuits, id)` gives the address, even before opening, and it can receive funds before it's opened. [Cerebr]
- **[chain] check:** for Cerebr #5, `ownerOf(5)` = `0xc742…960C` and the container's `owner()` = `0xc742…960C`. The wallet's controller is whoever holds the NFT.
- **For DECAP crack-to-own:** once the sponsor deposits the chip NFT into `DecapArena`, the arena is the wallet's owner, so the sponsor **can't drain it** while the bounty is live. On a win, the arena transfers the NFT and the wallet moves to the solver with it. On expiry, the NFT goes back to the sponsor.
- **Footgun:** never transfer a circuit NFT into its own container. That locks it forever. [Cerebr]
- `execute` needs the 0.0013 OKB `EXEC_FEE` as `msg.value`. Our arena never needs to call it. [Cerebr]

## 9. DeWEB (hosting our web app on-chain)

- Sites are files stored in `SiteRegistry`, keyed by a circuit's **container**, so the container must be **opened first (0.08 OKB)**. Files are stored in 24,000-byte chunks with a SHA-256 each, and reads above 8.4 MB are refused. [TAP-10]
- Activation for official viewers is `DomainBinding.bind(name, container, months)` paying `months × monthlyFee()`, and **`monthlyFee()` = 0 on X Layer today** [chain]. Names on X Layer carry area code 2, e.g. `#<id>@2.<processor number>`. [TAP-10]
- Upload cost is mostly storage gas: roughly 0.01–0.02 OKB per MB at 0.02 gwei (estimate; measure on a fork). Keep the build small.
- Publishing tool: TapeKit (referenced by TAP-10). **Still to do:** find TapeKit's upload command and test it on a fork before spending anything.

## 10. Trust and risks to state in our docs

- TapeOut's factory, circuit beacon, SiteRegistry, DomainBinding and hub are **upgradeable and not sealed**. The owner can change code and fees, and has already upgraded the factory once. TAP-02 says stored netlists and their evaluation are only immutable once the factory is sealed. [TAP-02], [chain]
- No independent audit has been published. [TAP-10], [Cerebr]
- So DecapArena should: re-read fees live, cap gas on `eval`, handle reverts safely, and say in the README that verification relies on TapeOut's current (upgradeable) code.

## 11. Still open (check before relying on them)

1. ~~Re-test on a fork~~ **Done 2026-12-04** (`contracts/test/XLayerFork.t.sol`, 4/4 pass at block ~77.6M). Measured gas:
   - tapeout: crackme32 (567 gates) 1.87M, oracle 0.81M, locked16 1.00M, crunchy4 6.99M
   - commit 147k; reveal OUTPUT_ONE (567 gates) 1.45M; reveal MATCH_ORACLE (16 challenges) 18.0M; finalize with NFT handover 371k
   - At 0.02 gwei the biggest of these costs about 0.0004 OKB.
   - **How to get BEM on X Layer (checked 2026-12-04):** X Layer BEM is a LayerZero OFT bridged from BNB Chain BEM `0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a`.
     - The BNB-side bridge is the OFT adapter `0xa84b8d3893de6e9922f2b29be1e1b115845f5e72`. It is owned by the TapeOut owner, its peer for X Layer (eid 30274) is our BEM address, and it holds exactly the X Layer total supply. So it's the real, official bridge.
     - There is no BEM trading pool on X Layer (DexScreener shows none). BEM trades on PancakeSwap on BNB Chain at about $7.1.
     - Route: buy ~0.32 BEM on PancakeSwap → `approve` the adapter → `send((30274, to, amountLD, minAmountLD, 0x, 0x, 0x), fee, refund)` with `msg.value` = LayerZero fee.
     - The bridge keeps 0.5% (send 0.3 BEM, receive 0.2985). shared decimals = 6, so the last 2 decimal places are dropped (amounts round down to 0.000001 BEM).
     - LayerZero fee quoted at about 0.0025 BNB. Total about $2 of BEM + about $2 of BNB fees.
     - We found no public bridge web page, so `contracts/script/BridgeBem.s.sol` does it. It's tested on a BNB Chain fork (`BridgeBemFork`, 4/4 pass) and dry-run against BNB mainnet. Steps are in `contracts/README.md`.
2. Confirm the gas cost of `eval` when called from a contract (Cerebr says its NeuralArena and Agent do this successfully).
3. Check that `eval` from inside our contract is deterministic and can't be skipped (e.g. `eval` on a circuit that is later upgraded away).
4. TapeKit DeWEB upload: the exact steps and the real cost per MB.
5. Download TAP-02's `vectors.json` and `reference.py` into our test suite.

# DECAP contracts

`src/DecapArena.sol` is the bounty arena. It's tested three ways:

| Command | What it does |
|---|---|
| `forge test` | 32 unit tests against a mock TapeOut processor. Fork tests skip themselves. |
| `DECAP_FORK=1 forge test --match-contract XLayerFork -vv` | Runs the arena on a copy of X Layer mainnet with the real TapeOut contracts. Nothing is sent. |
| `DECAP_FORK=1 forge test --match-contract BridgeBemFork -vv` | Runs the BEM bridge script on a copy of BNB Chain mainnet. Nothing is sent. |

Foundry lives in `C:\Users\admin\.foundry\bin`. It isn't on PATH yet. In Git Bash, run this first:
`export PATH="/c/Users/admin/.foundry/bin:$PATH"`

## Get BEM (needed before going live)

Since TapeOut's latest upgrade, two actions cost **BEM**, not OKB:
- creating our processor: 0.1 BEM
- each NAND mint before a tape-out: 0.01 BEM

BEM trades on BNB Chain, but nobody trades it on X Layer. So we buy it on BNB Chain and move it with TapeOut's own bridge. `script/BridgeBem.s.sol` does the moving. Before sending, it checks:
- the bridge still points at the right tokens,
- you have enough BEM and BNB,
- the amount is at most 2 BEM,
- you'll get exactly what the bridge quotes, and nothing less.

### What it costs (quoted 2026-12-04)
| Item | Amount |
|---|---|
| BEM to buy on PancakeSwap | ~0.31 BEM (we send 0.3) |
| Bridge cut | 0.5% (0.3 sent → 0.2985 arrives) |
| LayerZero fee | ~0.0025 BNB |
| BNB Chain gas (approve + send) | ~0.00003 BNB |
| **BNB to hold** | **~0.005 BNB** (the rest stays in your wallet) |

### Steps (Maverick runs these; Claude never touches the key)
1. On BNB Chain, in your own wallet, buy about 0.31 BEM on PancakeSwap. The BEM contract is `0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a`. Check that the address matches before you buy. Keep about 0.005 BNB for fees.
2. Save your key in Foundry's encrypted keystore. You type the key into a hidden prompt and pick a password. The key is never shown, never stored in plain text, and never pasted into chat.
   `cast wallet import decap-deployer --interactive`
3. Do a dry run. It sends nothing and prints what will happen.
   `forge script script/BridgeBem.s.sol --rpc-url bsc --sender <your address>`
4. If the numbers look right, send for real:
   `forge script script/BridgeBem.s.sol --rpc-url bsc --sender <your address> --account decap-deployer --broadcast`
5. Track the transfer on https://layerzeroscan.com using the transaction hash. Arrival usually takes a few minutes. Then check your balance on X Layer:
   `cast call 0x60e62Efa9405d6873C5deaBD4E6CC91c25363952 "balanceOf(address)(uint256)" <your address> --rpc-url xlayer`

Options: `BEM_AMOUNT` (8 decimals, default `30000000` = 0.3 BEM) and `BEM_TO` (default: your own address, which is the same address on X Layer).

If a public BNB Chain node is flaky (timeouts, "missing trie node"), run the command again or use another node: `--rpc-url https://bsc-dataseed1.binance.org`.

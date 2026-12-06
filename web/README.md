# DECAP web app

The site for the DECAP arena. It's a small static site (Vite + TypeScript + viem, no framework), so it can be hosted on-chain on DeWEB.

Everything it shows is read from the arena contract. There is no server and no database.

## Pages

- **Arena** (`#/`): all bounties, live counters, open vs finished.
- **Bounty** (`#/b/<id>`):
  - facts, hints, and the result
  - **Try it**: runs the real chip as a free read; for locked chips, it shows the locked and unlocked outputs side by side
  - **Attack lab**: runs the bot's SAT solver in your browser (a Web Worker), then commit and reveal with your wallet; the salt is kept in `localStorage` until you reveal, and for locked chips the key is checked on the arena's challenge inputs before the reveal is sent
  - bot run logs, if any
- **Leaderboard** (`#/leaderboard`): humans vs AI by season, crackers, defenders.
- **Testbed** (`#/testbed`): RLL, SARLock and Anti-SAT results.
- **Badge** (`#/badge/<processor>/<circuitId>`): an SVG and JSON badge from `certificationOf`.
- **Post a chip** (`#/post`): create a bounty with your wallet. No hints here; hint release uses the command-line tool, so hint secrets never touch the web.
- **How it works** (`#/about`).

## Run it locally (test data)

You need Foundry's `anvil` (in `C:\Users\admin\.foundry\bin`).

Terminal 1, start a local chain with labelled test bounties:

```powershell
cd web; npm install; npm run devchain
```

This writes `public/config.json`, `public/chips.json` and `public/runs/`. All three are git-ignored test data.

Terminal 2, start the site:

```powershell
cd web; npm run dev
```

Then open http://localhost:5173. A yellow banner says it's a test chain.

To commit or reveal locally, your wallet needs an anvil test account on chain 31337. Never use those keys on a real network.

## Mainnet

At go-live (build step 4), `public/config.json` is replaced by the mainnet one:

- network `xlayer`
- chain 196
- the X Layer RPC
- the deployed arena address
- explorer `https://www.oklink.com/x-layer`
- native symbol `OKB`

`chips.json` and `runs/` are replaced too. Then `npm run build` makes `dist/`, about 620 KB, which is what gets uploaded to DeWEB.

Before building for mainnet, delete the local test files from `public/`, so test data never ships.

## Where things are

| File | What it does |
|---|---|
| `src/chain.ts` | All contract reads |
| `src/wallet.ts` | Wallet connection and transactions; the site never sees a key |
| `src/solver.worker.ts` | In-browser SAT solver; reuses `solver/src/attacks.ts` |
| `src/netlists.ts` | Loads chip netlists from the chain; reuses `chips/src/chain.ts` |
| `src/pages/*` | One file per page |
| `scripts/devchain.ts` | Local test chain with test bounties |

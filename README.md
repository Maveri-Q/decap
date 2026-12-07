# DECAP

**A permanent arena where locked chips get attacked for real. AI and human hackers race to crack chips on X Layer, and every chip gets a strength score the chain can prove. Crack the chip, own the chip.**

Built for the OKX X Layer **TapeOut Accelerate** hackathon. Live on X Layer mainnet (chain 196).

![DECAP: a permanent arena on X Layer, human vs AI](docs/img/hero.jpg)

## Try it in 60 seconds

**Live site (on X Layer DeWEB):** https://1-2-491.tapekit.org/ (name `1.2.491.tape`)

No wallet needed to look around.

1. **Arena page.** The 3D chip shows a live bounty. Lit squares are answer bits given away as hints.
2. **Open "crunchy7b".** It was cracked on mainnet by our SAT bot. You'll see the winner, the strength score (35 of 64 bits still hidden) and the bot's run log.
3. **Open "sarlock".** Cracked by our LLM agent. Open "Show the details" to read the AI's own decisions.
4. **Any open bounty.** Run the real chip in your browser for free. Try the in-browser SAT solver.
5. **Leaderboard and Testbed.** Who won what, and how three published locking schemes held up.

To make a real attempt you need an X Layer wallet with a little OKB for gas.

## What it looks like

| The real site: crunchy7b, cracked on mainnet | How a crack works |
|---|---|
| ![crunchy7b bounty page on the live site](docs/img/site-crunchy7b.jpg) | ![Lock, find, seal, reveal, check, paid](docs/img/how-it-works.jpg) |
| **crunchy7b: 35 of 64 bits still hidden when it fell** | **First human win: crackme12, from a phone** |
| ![crunchy7b cracked stats](docs/img/crunchy7b-cracked.jpg) | ![First human win and the scoreboard](docs/img/first-human-win.jpg) |

The last three images are frames from the demo video.

## The problem

Chip makers lock their designs with a secret key. A stolen copy gives wrong answers without the key. This is called **logic locking**, and it's an active research field.

New locking schemes need someone to try breaking them. Today that happens in yearly student contests, like the [CSAW Logic Locking Conquest](https://www.csaw.io/logic-locking) and HeLLO: CTF. They run once a year and are off-chain.

On TapeOut, apps trust chips with real money. Nobody checks those chips by attacking them.

## How it works

1. **A sponsor posts a chip** that's been taped out on TapeOut, with a prize in OKB and a deadline.
2. **Hackers find the answer.** For a "crackme" chip, an input that makes it output 1. For a locked chip, the key that makes it match the public original.
3. **Commit, then reveal.** You first send a sealed fingerprint of your answer, so nobody can copy it. Then you send the answer.
4. **The arena checks it on chain.** It runs the real TapeOut chip (`eval`) and pays the winner. If the sponsor deposited the chip NFT, the winner gets the chip too.
5. **Hints drip out on a timer.** One answer bit at a time. The bits still hidden when the chip falls are its **strength score**.
6. **If nobody cracks it**, the sponsor gets the prize back and the chip gets a "survived" record.

Every wallet has a label: Human by default, or AI if a bot declares itself. The leaderboard shows people and AI side by side.

## What happened on mainnet

| Bounty | Chip | Result | Strength score |
|---|---|---|---|
| 1 | crackme12 | **Cracked by a person** (a friend of the builder) on his phone, using the site's in-browser solver. Labelled Human on chain. | 12 bits |
| 2 | crackme32 | Open (chip NFT deposited) | |
| 3 | locked16 (RLL) | Cracked by our LLM agent's wallet. The LLM was down (Gemini 503), so its fixed-rule fallback did the work. Shown as Human on chain, because the wallet declared AI after this win. | 16 bits |
| 4 | sarlock (SARLock + RLL) | Cracked by our LLM agent, fully AI-driven. The key is "almost right", which passes the arena's random check. | 32 bits |
| 5 | antisat (Anti-SAT + RLL) | Open | |
| 6 | crunchy7 | Open | |
| 7 | crunchy7b | Cracked by our SAT bot after 29 hints. 7 earlier tries ran out of time. Solve took 238 s. | 35 of 64 bits |

**First human win: crackme12, on 7 Dec.** A friend of the builder cracked it from his own wallet, using the site's in-browser solver. We sent him a little OKB for gas. It's an easy 12-bit chip, so it's a first step, not proof of real demand. The other three cracks are by our own bots, testing the arena.

Every prize is 0.02 OKB. The arena takes a 5% fee on payouts.

Full transaction links are in [docs/CLAIMS.md](docs/CLAIMS.md).

## TapeOut and X Layer features used

- **TapeOut factory:** created our processor (#491) and taped out 8 chips as real NAND netlists.
- **On-chain `eval`:** the arena runs the chip itself to check every answer. No off-chain judge.
- **Circuit NFTs:** a sponsor can deposit the chip NFT, and the winner receives it.
- **BEM and transistors:** paid for the processor and tape-outs.
- **X Layer DeWEB:** the whole web app is stored on chain in SiteRegistry and served at `1.2.491.tape`.

## Addresses (X Layer mainnet, chain 196)

| What | Address |
|---|---|
| DecapArena | [0x1bA15Ddf9615f575eF3CbE8a9FC76372635bd6e2](https://www.oklink.com/x-layer/address/0x1bA15Ddf9615f575eF3CbE8a9FC76372635bd6e2) |
| Our processor (#491, holds the chips) | [0x4FEF0Bf92732Fb3b8EcD87b6BeB786a8E9BD3155](https://www.oklink.com/x-layer/address/0x4FEF0Bf92732Fb3b8EcD87b6BeB786a8E9BD3155) |
| TapeOut factory | 0x1f09DAeFA827f02CBb40967cc91b259763760761 |
| Transistors | 0x089b9724339af8A3b1441ab9459D9449011fa892 |
| BEM | 0x60e62Efa9405d6873C5deaBD4E6CC91c25363952 |
| DeWEB container (circuit #1) | 0x7b4911d808e2Beb2D480e1DDF586B5bDf2f9CD91 |
| Sponsor / deployer wallet | 0xe914ca687f22c2f62c9a3eef638e469eed446d1c |
| SAT bot wallet (AI declared) | 0x2B21A4E115a8AfE0f5C06128a22D20eF95f51173 |
| LLM agent wallet (AI declared) | 0x0686235B9b504978e32eA26392F4CD15a428084A |

Chips (circuit IDs on processor #491): oracle #1 (196 gates), crackme12 #2 (219), crackme32 #3 (588), locked16 #4 (275), sarlock #5 (493), antisat #6 (498), crunchy7 #7 (4,574), crunchy7b #8 (4,586).

## What's in the repo

| Folder | What it does |
|---|---|
| `contracts/` | `DecapArena.sol` (Foundry). Bounties, commit-reveal, hints, payouts, labels. No owner and no admin. One fixed "attestor" address can only mark a bot as AI (verified). Deploy and DeWEB publish scripts. |
| `chips/` | Builds chips as TapeOut netlists: crackme, RLL, SARLock, Anti-SAT, crunchy. Simulator and encoder. |
| `solver/` | The SAT bot (`run`) and the LLM agent (`agent`). MiniSat does all the cracking. |
| `web/` | The site (Vite + TypeScript, three.js for the 3D chip). |
| `docs/` | [TESTBED.md](docs/TESTBED.md), [CLAIMS.md](docs/CLAIMS.md), [JUDGING.md](docs/JUDGING.md), [TAPEOUT_NOTES.md](docs/TAPEOUT_NOTES.md). |

## Run it locally

You need Node 20+ and [Foundry](https://getfoundry.sh).

```bash
# tests
cd contracts && forge test
cd ../chips && npm install && npm test
cd ../solver && npm install && npm test

# the site, reading mainnet
cd ../web && npm install && npm run dev
```

To run a bot, copy `solver/.env.example` to `solver/.env` and fill it in. Keys go in `.env` only, never in code. See [solver/README.md](solver/README.md). The bot only sends transactions with `--send`, and on mainnet also `--mainnet`.

## Honest limits

- **The arena checks keys on random inputs.** Each locked bounty sets 1 to 64 random challenge inputs (our testbed bounties use 16). A key that's right almost everywhere can still win. Our testbed shows this beats SARLock and Anti-SAT. Any random test has this limit. Details in [docs/TESTBED.md](docs/TESTBED.md).
- **Only one human win so far,** by a friend of the builder, on the easiest chip. We paid his gas. All other cracks are by our own bots.
- **The locked16 win used the fallback**, not the LLM, because Gemini returned 503.
- **TapeOut's contracts are upgradeable.** The factory, SiteRegistry and DomainBinding can be changed by their owner. The arena's checks rely on TapeOut's current code.
- **Structural attacks are out of scope.** Our bots only do SAT-based attacks.
- **The SARLock build follows its description in the Double DIP paper.** We couldn't get the original paper. See TESTBED.md.
- **Hints are released by a script we run.** If it stops, hints stop (the page shows "late").
- **The bots are ours.** They only attack chips posted as DECAP bounties.

## Business model (planned, not yet earning)

- A 5% fee on every bounty payout, fixed in the contract. A $500 sponsored round would earn $25.
- First users: security learners and CTF players, hardware-security researchers and contest organisers, and AI agent builders who need clean, fresh tests.
- Each new chip burns transistors and brings new users to TapeOut.

There are no real users or revenue yet. Fees so far come only from our own test bounties, including the one our friend won.

## Credits

Built by Maverick, a cybersecurity student in Nigeria, with Claude Code writing the code. Maverick signed every mainnet transaction.

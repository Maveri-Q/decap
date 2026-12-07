# DECAP against the judging criteria

Proof links are in [CLAIMS.md](CLAIMS.md). Live site: https://1-2-491.tapekit.org/

## 1. User value and commercial potential

- **The need is real.** Hardware-security contests already ask people to break locked chips (CSAW Logic Locking Conquest, HeLLO: CTF). They run once a year, off-chain. DECAP runs all year, with real prizes and the chain as the judge.
- **Who uses it first:** security learners and CTF players, hardware-security researchers, and AI agent builders who need fresh tests that can't be found online.
- **Inside TapeOut:** any app that trusts a chip with money can post that chip as a bounty. If it survives, it gets a public "survived X days, Y attempts, Z prize" record.
- **How it earns:** a 5% fee on every payout, fixed in the contract. A $500 round earns $25.
- **Honest status:** no outside users or revenue yet. One friend of the builder cracked the easiest chip from his phone, with gas we sent him.

## 2. Innovation

- **The attack side of TapeOut.** Other entries check whether a chip matches its spec. DECAP asks who can break it, AI or human, and pays them.
- **Crack the chip, own the chip.** The winner can receive the chip NFT.
- **Strength score from hints.** One answer bit is given away on a timer. The bits still hidden when the chip falls are its score. crunchy7b fell with 35 of 64 bits hidden.
- **AI vs human on one board.** Wallets carry on-chain labels (Human, AI declared, AI verified).
- **A real testbed.** Three published locking schemes (RLL, SARLock, Anti-SAT) are live. The results show a real limit: random-input checks can be beaten by "almost right" keys. See [TESTBED.md](TESTBED.md).

## 3. Ecosystem integration

- **TapeOut factory:** our processor #491 and 8 taped-out chips.
- **On-chain `eval`:** the arena runs each chip to check every answer and every challenge input.
- **Circuit NFTs:** can be deposited and handed to the winner (bounty 2 has one deposited).
- **BEM and transistors:** used to pay for the processor and chips.
- **X Layer DeWEB:** the site lives in SiteRegistry, served at `1.2.491.tape`. Our publish script skips unchanged files, so updates are cheap.
- **X Layer mainnet:** three full cracks (commit, reveal, finalize, withdraw).

## 4. Product completeness, UX and demo

- Browse with no wallet. Run any chip in the browser for free. In-browser SAT solver.
- Live chain reads with an instant first load (snapshot plus cache), skeleton loaders, light and dark mode.
- Every bot run has a readable log, including the LLM agent's own decisions.
- Tests: Foundry tests for the arena, Vitest tests for the chip builder and the bots.
- Honest limits are listed in the README.

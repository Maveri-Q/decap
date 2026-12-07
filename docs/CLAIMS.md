# Claims and evidence

Every claim in the README, with where to check it. All transactions are on X Layer mainnet (chain 196). Links go to OKLink.

Tx link format: `https://www.oklink.com/x-layer/tx/<hash>`

## The arena is live on mainnet

| Claim | Evidence |
|---|---|
| DecapArena is deployed | Deploy tx [0xec981e09…0535](https://www.oklink.com/x-layer/tx/0xec981e090777b97c8b389690e75fd37b75fad84f0e79116e242d036cad3e0535). Address 0x1bA15Ddf9615f575eF3CbE8a9FC76372635bd6e2 |
| Our processor was created on TapeOut | `createCPU` tx [0x463c1c8d…b5ea](https://www.oklink.com/x-layer/tx/0x463c1c8d09ec651e11377e3d30925e5194ab5d06ad7672dbb788adacb883b5ea) |
| Chips are taped out as real netlists | `tapeout` txs, for example [0xa4aa8c4b…cefd](https://www.oklink.com/x-layer/tx/0xa4aa8c4b3b5d8743890e18ae0d05fd08a021fee69a8611a110f68e216a1fcefd) and [0x1d0b2430…cb72](https://www.oklink.com/x-layer/tx/0x1d0b2430186c3162f31e3a282a8023d786703bd83feab0dfe6b0bd2a9cd4cb72). Full list in `contracts/broadcast/GoLive.s.sol/196/run-latest.json` |
| Six seed bounties were posted | `createBounty` txs, for example [0xc2a12d0c…c5b](https://www.oklink.com/x-layer/tx/0xc2a12d0ca2d4062b06dfe3733f6adc8b93dac92679af9bfbd5be891a11c2bc5b). Same broadcast file |
| Chip IDs and gate counts | `contracts/deployments/xlayer.json`, `contracts/deployments/xlayer-crunchy7b.json` |
| 5% fee, no owner, no admin | `contracts/src/DecapArena.sol` (`feeBps` is immutable, set to 500 at deploy) |

## Four real cracks

**Bounty 1, crackme12. The first human win.** Won by 0xfb487f0B28Eb81ec549595C41cEe7055f0A49414, a friend of the builder, on his phone. He used the site's in-browser SAT solver, then sent the answer from his own wallet. Label Human (`winnerLabel` 0). Strength score 12 (no hints). The builder sent him a little OKB for gas. Prize 0.02 OKB, so 0.019 OKB after the 5% fee.

| Step | Tx |
|---|---|
| Commit (block 77,910,832) | [0x149c5660…b9c4](https://www.oklink.com/x-layer/tx/0x149c5660d4134aa0bb8823453bed90975c6877544d7cba94048b93c5e2e3b9c4) |
| Reveal (block 77,910,855) | [0x966fde94…6a18](https://www.oklink.com/x-layer/tx/0x966fde949dcdc1d13fc25ca21b5e27ab2871e6825e21e5e2bef6fe52208b6a18) |
| Finalize (block 77,911,142) | [0xf7b1ed29…cebd](https://www.oklink.com/x-layer/tx/0xf7b1ed295e1315bd2c041696d14e17f7e24f29eecfc0288c3e2dea23008dcebd) |
| Withdraw prize (block 77,911,713) | [0x995ff5ab…854f](https://www.oklink.com/x-layer/tx/0x995ff5ab592055484733fa1a040c990d9aadbb6be1c806ebb181ebdccf68854f) |

**Bounty 3, locked16.** Won by the LLM agent wallet 0x0686235B…084A, through its fixed-rule fallback (the LLM returned 503). Strength score 16 (no hints given).

| Step | Tx |
|---|---|
| Commit | [0x09ea9502…8a28](https://www.oklink.com/x-layer/tx/0x09ea950293faad77b460a174c468c9d1fa3d93369ef62ddc1a6d0f81be893a28) |
| Reveal | [0xbecc098d…298c](https://www.oklink.com/x-layer/tx/0xbecc098df561242a9eaa82d9b249b7ed59f82920cef01fc211e699256c54298c) |
| Finalize | [0x95cf0749…39be](https://www.oklink.com/x-layer/tx/0x95cf07498bb317bcedda7054edcad353c2ddace24ec03749a7b4716cda9839be) |
| Withdraw prize | [0x8648c95c…5d48](https://www.oklink.com/x-layer/tx/0x8648c95ca8b4b8f8208a169fc9622f4f8d52de8c8aa00f82a746407649005d48) |

**Bounty 4, sarlock.** Won by the LLM agent, fully AI-driven. The key is approximate ("almost right"). Strength score 32 (no hints given).

| Step | Tx |
|---|---|
| Commit | [0xbca61ab0…b527](https://www.oklink.com/x-layer/tx/0xbca61ab02fa88ff5b135ba2cc440d3960e99eff2c5c242d6a5bf4ab288feb527) |
| Reveal | [0x0586ffe4…09fe](https://www.oklink.com/x-layer/tx/0x0586ffe4ad2413cbe0b4641d849866a7aa5f464908fc64bdcef965a655ee09fe) |
| Finalize | [0xa4ee3cdb…ea49](https://www.oklink.com/x-layer/tx/0xa4ee3cdbc2cf486e57e3e48d065a0f7296cbd3a7d698d49dffc68ac7f0ceea49) |
| Withdraw prize | [0x9fa709aa…aafaab](https://www.oklink.com/x-layer/tx/0x9fa709aae7535a6e72f49e7e9889cff878ad797140cd34a215aad0a65e0afaab) |

**Bounty 7, crunchy7b.** Won by the SAT bot 0x2B21A4E1…1173 (AI declared) after 29 hints. 35 of 64 bits still hidden. Answer 0x999f39fe8604c282. Solve time 238 s.

| Step | Tx |
|---|---|
| Chip taped out | [0x6c63fff3…ef9e](https://www.oklink.com/x-layer/tx/0x6c63fff3cdf7b9604b573710400b9b62d221f98e048a6415ef0ebccb198fef9e) |
| Bounty posted (block 77,815,813) | [0xcb763fd6…679b](https://www.oklink.com/x-layer/tx/0xcb763fd638bfab8844172a9452d4586ebc41e0d52f0c8daea0ed88443d70679b) |
| Commit | [0x689e74e2…84d9](https://www.oklink.com/x-layer/tx/0x689e74e22a397f87da8c86b6f15318f511f196e80388dbbfb47b02dd6e8684d9) |
| Reveal | [0x1e2da16a…eb91](https://www.oklink.com/x-layer/tx/0x1e2da16ad67f60d165ac11ae0a803b9e82e58e37a183da91965640869a70eb91) |
| Finalize | [0xb399532e…c25c](https://www.oklink.com/x-layer/tx/0xb399532ea9102e21cbaa3a94e858bc6e15b6e69474a694f8ab803d841dc2f25c) |
| Withdraw prize | [0xeeb9123c…e612](https://www.oklink.com/x-layer/tx/0xeeb9123ca91d42ee5dd8af954ce374db98351c9dbe093d9b4bec73cd8075e612) |

Run logs for each crack (steps, timings, AI decisions) are on the live site's bounty pages.

| Claim | Evidence |
|---|---|
| One human win, three bot wins | `winner` of bounty 1 is our friend's wallet. Bounties 3, 4 and 7 were won by our two bot wallets. Bounties 2, 5 and 6 have no winner. Read `getBounty` on the arena |
| locked16 shows "Human" on chain | Bounty 3 `winnerLabel` is 0. The agent wallet declared AI after that win |
| 7 earlier crunchy7b tries ran out of time | Run logs on the crunchy7b page ("earlier tries that ran out of time") |

## The site is on DeWEB

| Claim | Evidence |
|---|---|
| Container opened | [0xb233c50f…ff8c](https://www.oklink.com/x-layer/tx/0xb233c50f66696168c3afeb78d42b4145ec3ccd4eafc163c418cfca7a5f00ff8c) (opener fee 0.08 OKB) |
| 34 files written, name bound | 90 txs, last one [0x4921e7a5…1ecf](https://www.oklink.com/x-layer/tx/0x4921e7a5b38da84da7a44a5221d7ec8049badfb7428c2cc13fac42edd1c61ecf). Full list in `contracts/broadcast/PublishSite.s.sol/196/run-latest.json` |
| Live at `1.2.491.tape` | https://1-2-491.tapekit.org/ |

## Testbed results

| Claim | Evidence |
|---|---|
| RLL falls to the exact SAT attack; SARLock and Anti-SAT hold against it but fall to an approximate attack | Local measurements in [TESTBED.md](TESTBED.md). Tests in `chips/test/testbed.test.ts` and `solver/test/attacks.test.ts` |
| SARLock fell on mainnet to an approximate key | Bounty 4 above |

## Mocks and things that are not real yet

- No outside users, partners or revenue. All bounties were posted by our own wallet. The one human winner is a friend of the builder, and we paid his gas.
- The business model is a plan. The 5% fee is real in the contract, but it has only been paid on our own test prizes.
- The local dev chain (`npm run devchain`) uses test data. The site says so when it runs on it.
- CSAW and HeLLO: CTF are cited as proof the problem is real. They are not partners.

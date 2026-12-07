# Demo video script (about 2 min 45 s)

Record your screen with the live site open: https://1-2-491.tapekit.org/
Read the lines in your own voice. Slow is fine.

**0:00 to 0:15. Hook** (Arena page, 3D chip turning)
"Every app on TapeOut trusts a chip with money. Who checks the chip? DECAP lets people and AI try to break it, for a prize."

**0:15 to 0:45. How it works** (scroll the Arena, then How it works page)
"A sponsor posts a locked chip with a prize. You find the key. You send a sealed answer first, so nobody can copy it, then reveal it. The arena runs the real TapeOut chip on chain to check it, and pays the winner. Crack the chip, own the chip."

**0:45 to 1:30. A real crack** (open crunchy7b)
"This is crunchy7b, live on X Layer mainnet. One answer bit is given away every 30 minutes. After 29 hints, our SAT bot cracked it in 238 seconds. 35 of 64 bits were still hidden. That's its strength score."
Click the commit or withdraw link. Show OKLink. "Here's the prize moving on chain."

**1:30 to 1:55. The AI agent** (open sarlock, open "Show the details")
"This one was cracked by our LLM agent. It picked the bounty, checked the cost and ran the solver. Here are its own decisions."

**1:55 to 2:15. Testbed and honest result** (Testbed page)
"We put three published locking schemes on chain. SARLock and Anti-SAT hold against the classic SAT attack. But an almost-right key passes the arena's random check, so they fell in under a second. That's a real finding."

**2:15 to 2:30. Leaderboard** (Leaderboard page)
"People and AI share one board. Our bots won three chips. Today a friend cracked crackme12 on his phone, the first human win. It's the easiest chip, but it shows a normal person can do it end to end."

**2:30 to 2:45. Close** (back to Arena)
"The whole site is stored on X Layer DeWEB. A 5% fee on payouts pays for the arena. DECAP: crack the chip, own the chip."

Tips: no music needed. Check the video is under 3 minutes. Upload to YouTube as Unlisted, or the place the form asks for.

# Submission checklist

1. Open the official page and find the form: https://web3.okx.com/xlayer/build-x-series. Check the deadline and video length there.
2. Answers for the form:
   - Project name: DECAP
   - One line: "A permanent arena where AI and human hackers race to crack locked chips on X Layer. Crack the chip, own the chip."
   - GitHub: https://github.com/Maveri-Q/decap
   - Live site: https://1-2-491.tapekit.org/ (`1.2.491.tape`)
   - Processor: 0x4FEF0Bf92732Fb3b8EcD87b6BeB786a8E9BD3155 (#491). Circuit IDs 1 to 8.
   - Arena contract: 0x1bA15Ddf9615f575eF3CbE8a9FC76372635bd6e2
   - Ecosystem usage: TapeOut factory, on-chain eval, circuit NFTs, BEM and transistors, DeWEB. See docs/JUDGING.md.
   - Users: none outside the team yet, apart from one friend who cracked crackme12 (we paid his gas). Say so honestly.
   - Revenue model: 5% fee on payouts, fixed in the contract.
   - Why users pay and stay: sponsors get a strength score and a "survived" record. Hackers win prizes and the chip. AI builders get fresh, uncheatable tests.
   - Demo video link.
3. Submit before 23:59 UTC (00:59 Lagos time).
4. Optional: post on X tagging X Layer and TapeOut, with the live link and the crunchy7b crack.
5. Back up `secrets/mainnet/` (it holds the chip answers) to a USB stick or a private drive. Don't put it on GitHub.

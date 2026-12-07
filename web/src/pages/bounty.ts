import type { Address, Hex } from 'viem';
import { keccak256, encodeAbiParameters } from 'viem';
import {
  ARENA_ABI, LABELS, Mode, Status, ZERO, agentInfo, blockNumber, challengeInputs, circuitInfo, commitOf, evalCircuit, getBounty, getRecord,
  labelOf, nftOwed, winningAnswer, balanceOf, hintsStopped, type Bounty,
} from '../chain';
import { chipInfo, config, winnerTag } from '../config';
import { compile, intToBits, packBits, bytesToHex } from '../../../chips/src/netlist';
import { loadFlat } from '../netlists';
import { connect, currentAccount, onAccountChange, send } from '../wallet';
import { addr, callout, h, hexToBits, icon, loading, money, pill, timeLeft, when, tx, errorBox } from '../ui';

/** A card title with a small icon tile. */
const cardHead = (tag: 'h2' | 'h3', ico: string, title: string, tone = '') => h(tag, { class: 'withicon' }, h('span', { class: `tile ${tone}` }, icon(ico, 16)), title);
import { chipName, schemeOf } from './arena';
import type { SolveReply, SolveRequest } from '../solver.worker';

const toHex = (bits: number[]) => bytesToHex(packBits(bits)) as Hex;

export async function bountyPage(root: HTMLElement, idStr: string): Promise<void> {
  const id = BigInt(idStr);
  const wait = loading(undefined, 'cards');
  root.append(wait);
  const b = await getBounty(id);
  wait.remove();
  if (b.status === Status.NONE) {
    root.append(h('h1', {}, `Bounty #${id}`), h('p', {}, 'This bounty does not exist.'));
    return;
  }
  const info = chipInfo(b.processor, b.circuitId);
  const testbed = config().testbed[id.toString()];

  root.append(
    h('p', {}, h('a', { href: '#/' }, '← Arena')),
    h(
      'header',
      { class: 'pagehead' },
      h('span', { class: 'tile big' }, icon('chip', 28)),
      h('div', {}, h('h1', {}, `${chipName(b)} `, pill(b)), h('p', { class: 'lede' }, `Bounty #${id}. `, schemeOf(b), '. ', modeText(b))),
    ),
  );
  if (testbed) {
    root.append(
      h(
        'div',
        { class: 'callout glass' },
        h('span', { class: 'tile peach' }, icon('flask', 18)),
        h('div', {},
        h('b', {}, 'Testbed chip. '),
        'A scheme from a research paper. It beats the exact SAT attack, but an almost-right key still wins here. ',
        h('a', { href: '#/testbed' }, 'See the testbed'),
        '.',
        ),
      ),
    );
  }

  const grid = h('div', { class: 'grid2' });
  root.append(grid);
  grid.append(factsCard(b), await hintsCard(b));
  root.append(structureCard(b));

  if (b.status === Status.CRACKED || b.status === Status.SURVIVED || b.status === Status.PENDING) root.append(await recordCard(b));
  root.append(tryItCard(b));
  root.append(attackLab(b));
  root.append(await runLogs(b));
}

function modeText(b: Bounty): string {
  return b.mode === Mode.OUTPUT_ONE
    ? `Find an input of ${b.answerBits} bits that makes the chip output 1.`
    : `Find the ${b.answerBits}-bit key that unlocks the chip. The arena tests it on ${b.challenges} random inputs.`;
}

function factsCard(b: Bounty): HTMLElement {
  const row = (k: string, v: Node | string) => [h('dt', {}, k), h('dd', {}, v)];
  const ended = Number(b.deadline) < Date.now() / 1000;
  return h(
    'div',
    { class: 'card' },
    cardHead('h3', 'info', 'Facts'),
    h(
      'dl',
      { class: 'facts' },
      row('Prize', money(b.prize) + (b.nftDeposited ? ' + the chip NFT' : '')),
      row('Deadline', `${when(b.deadline)} (${ended ? 'ended' : timeLeft(b.deadline)})`),
      row('Posted by', addr(b.sponsor)),
      row('Chip', h('span', {}, addr(b.processor, 'processor'), ` circuit #${b.circuitId}`)),
      b.mode === Mode.MATCH_ORACLE ? row('Unlocked reference', h('span', {}, addr(b.oracleProcessor, 'processor'), ` circuit #${b.oracleId}`)) : [],
      row('Answer size', `${b.answerBits} bits`),
      b.mode === Mode.MATCH_ORACLE ? row('Data inputs', `${b.dataBits} bits`) : [],
      row('Season', String(b.season)),
      row('Answers sent', b.commits ? `${b.commits} (${b.labelCommits[0] ?? 0} Human, ${(b.labelCommits[1] ?? 0) + (b.labelCommits[2] ?? 0)} AI)` : 'None yet'),
      row('Wrong answers', String(b.wrongReveals)),
      row('Build fingerprint', h('span', { class: 'mono', title: `${b.seedCommitment}. A hash the defender published of how the chip was made.` }, `${b.seedCommitment.slice(0, 10)}…${b.seedCommitment.slice(-6)}`)),
      row('Badge', h('a', { href: `#/badge/${b.processor}/${b.circuitId}` }, 'Chip badge')),
    ),
  );
}

async function hintsCard(b: Bounty): Promise<HTMLElement> {
  const card = h('div', { class: 'card' }, cardHead('h3', 'clock', 'Hints', 'peach'));
  if (b.hintCount === 0) {
    card.append(h('p', { class: 'muted' }, 'This bounty gives no hints.'));
    return card;
  }
  const bits = h('div', { class: 'bitgrid', role: 'img', 'aria-label': `${b.hintsRevealed} of ${b.answerBits} answer bits made public` });
  for (let i = 0; i < b.answerBits; i++) {
    const known = i < b.hintsRevealed;
    const v = Number((b.revealedBits >> BigInt(i)) & 1n);
    bits.append(h('i', { class: known ? (v ? 'one' : 'zero') : '', title: known ? `Bit ${i + 1}: ${v}` : `Bit ${i + 1}: hidden` }, known ? String(v) : ''));
  }
  const next = Number(b.start) + (b.hintsRevealed + 1) * b.hintInterval;
  const stopped = b.status === Status.OPEN && (await hintsStopped(b.id));
  card.append(
    h('p', {}, `One answer bit goes public every ${b.hintInterval % 60 ? `${b.hintInterval} seconds` : `${b.hintInterval / 60} minutes`}. ${b.hintsRevealed} of ${b.hintCount} out so far.`),
    h('p', { class: 'muted' }, 'Answer bits, first bit top left. Lit squares are public.'),
    bits,
    b.hintsLate || stopped
      ? h('p', { class: 'error' }, 'The defender missed a hint. Hints have stopped and the record will say so.')
      : b.hintsRevealed < b.hintCount && b.status === Status.OPEN
        ? h('p', { class: 'muted' }, next * 1000 < Date.now() ? `Next hint was due ${when(next)}. The defender has 1 hour of grace, then hints stop.` : `Next hint due ${when(next)}.`)
        : "",
  );
  return card;
}

async function recordCard(b: Bounty): Promise<HTMLElement> {
  const card = h('div', { class: 'card' }, cardHead('h2', 'trophy', 'Result'));
  if (b.status === Status.PENDING) {
    const now = await blockNumber();
    card.append(
      h('p', {}, 'Cracked by ', addr(b.winner), ` (${winnerTag(b.winner, b.winnerLabel, LABELS)}). Anyone who sent an answer earlier can still reveal until block ${b.claimEndBlock}. Now: block ${now}.`),
    );
    if (now > b.claimEndBlock) card.append(actionButton('Close the bounty and pay the winner', () => send(config().arena, ARENA_ABI, 'finalize', [b.id])));
    return card;
  }
  const r = await getRecord(b.id);
  if (r.cracked) {
    const ans = await winningAnswer(b.id);
    const bot = config().bots[r.winner.toLowerCase()];
    const declared = r.winnerLabel > 0 ? await agentInfo(r.winner).catch(() => '') : '';
    card.append(
      h(
        'dl',
        { class: 'facts' },
        h('dt', {}, 'Winner'),
        h('dd', {}, addr(r.winner), h('div', {}, winnerTag(r.winner, r.winnerLabel, LABELS), bot ? h('span', {}, ' ', h('a', { href: bot.code, target: '_blank', rel: 'noopener' }, 'See its code')) : null)),
        declared ? [h('dt', {}, 'Agent says'), h('dd', {}, declared)] : [],
        h('dt', {}, 'Time to crack'),
        h('dd', {}, `${Number(r.blocksToSolve).toLocaleString()} blocks`),
        h('dt', {}, 'Answer'),
        h('dd', { class: 'mono' }, ans),
        h('dt', {}, 'Strength score'),
        h('dd', {}, `${r.hiddenBits} of ${r.answerBits} bits were still hidden when it fell`),
        h('dt', {}, 'Prize paid'),
        h('dd', {}, money(r.prize)),
      ),
    );
    if (r.hintMismatch) card.append(h('p', { class: 'error' }, "The winning answer doesn't match the defender's hints. The defender's hints were wrong."));
    if (b.nftDeposited) {
      const owed = await nftOwed(b.id);
      if (owed !== ZERO) card.append(h('p', {}, 'The chip NFT is waiting for ', addr(owed), '. ', actionButton('Claim the chip NFT', () => send(config().arena, ARENA_ABI, 'claimNft', [b.id]))));
      else card.append(h('p', {}, 'The chip NFT went to the winner.'));
    }
  } else {
    card.append(
      h('p', {}, `Nobody cracked it in time, so the prize went back to the defender. ${r.commits} answers sent, ${r.wrongReveals} wrong.`),
      h('p', {}, h('b', {}, `Strength score: survived with ${r.hiddenBits} of ${r.answerBits} bits hidden.`)),
    );
    if (r.hintsStopped) card.append(h('p', { class: 'muted' }, 'Hints stopped early because the defender missed one.'));
  }
  return card;
}

function actionButton(label: string, fn: () => Promise<unknown>): HTMLElement {
  const btn = h('button', {}, label);
  const msg = h('span', { class: 'muted' });
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    msg.textContent = 'Waiting for your wallet…';
    try {
      await fn();
      msg.textContent = 'Done. If you won, scroll down and tap "Withdraw my winnings".';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (e) {
      msg.textContent = shortErr(e);
      btn.disabled = false;
    }
  });
  return h('span', { class: 'row' }, btn, msg);
}

function shortErr(e: unknown): string {
  const m = e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : String(e);
  return m.split('\n')[0]!.slice(0, 200);
}

// ---------- Chip structure: gate count, depth, and gates per level ----------

function structureCard(b: Bounty): HTMLElement {
  const card = h('div', { class: 'card' }, cardHead('h2', 'chip', 'Inside the chip', 'mint'));
  const body = h('div', {}, h('p', { class: 'muted pulse' }, 'Downloading the chip design (its gate list) from X Layer…'));
  card.append(body);
  void (async () => {
    try {
      const [flat, ci] = await Promise.all([loadFlat(b.processor, b.circuitId), circuitInfo(b.processor, b.circuitId)]);
      const S = 2 + flat.nIn + flat.elements.length;
      const level = new Uint16Array(S);
      const perLevel: number[] = [];
      flat.elements.forEach((e, i) => {
        if (e.op !== 'NAND') return;
        const l = Math.max(level[e.a]!, level[e.b]!) + 1;
        level[2 + flat.nIn + i] = l;
        perLevel[l - 1] = (perLevel[l - 1] ?? 0) + 1;
      });
      const depth = perLevel.length;
      const canvas = h('canvas', { class: 'viz', width: '900', height: '160' });
      body.replaceChildren(
        h(
          'dl',
          { class: 'facts' },
          h('dt', {}, 'Gates'),
          h('dd', {}, `${ci.gates.toLocaleString('en-US')} NAND gates`),
          h('dt', {}, 'Depth'),
          h('dd', {}, `${depth} gates on the longest path`),
          h('dt', {}, 'Pins'),
          h('dd', {}, `${flat.nIn} inputs, ${flat.nOut} output${flat.nOut === 1 ? "" : "s"}`),
        ),
        h('p', { class: 'muted' }, 'Gates per layer. Inputs on the left, outputs on the right.'),
        canvas,
      );
      drawLevels(canvas, perLevel);
    } catch (e) {
      body.replaceChildren(h('p', { class: 'muted' }, `Could not load the chip design: ${shortErr(e)}`));
    }
  })();
  return card;
}

function drawLevels(c: HTMLCanvasElement, perLevel: number[]): void {
  const ctx = c.getContext('2d');
  if (!ctx || !perLevel.length) return;
  const style = getComputedStyle(document.documentElement);
  const max = Math.max(...perLevel);
  const w = c.width / perLevel.length;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = style.getPropertyValue('--accent').trim() || '#0a6b5a';
  perLevel.forEach((n, i) => {
    const bh = Math.max(1, (n / max) * (c.height - 18));
    ctx.fillRect(i * w + w * 0.1, c.height - bh, Math.max(1, w * 0.8), bh);
  });
  ctx.fillStyle = style.getPropertyValue('--muted').trim() || '#6b6b6b';
  ctx.font = '13px system-ui, sans-serif';
  ctx.fillText(`max ${max} gates at one depth`, 6, 14);
}

// ---------- Try it: call the chip on-chain (free, read-only) ----------

function tryItCard(b: Bounty): HTMLElement {
  const card = h('div', { class: 'card' }, cardHead('h2', 'bolt', 'Try it', 'peach'), h('p', { class: 'muted' }, `Run the real chip on ${config().network === 'xlayer' ? 'X Layer' : 'the test chain'} for free. No wallet needed.`));
  const out = h('div', { class: 'out' }, 'Result shows here.');
  if (b.mode === Mode.OUTPUT_ONE) {
    const inp = h('input', { class: 'wide', placeholder: `Input as hex, ${Math.ceil(b.answerBits / 8)} bytes, e.g. 0x00…` });
    const run = h('button', {}, 'Run the chip');
    run.addEventListener('click', async () => {
      out.textContent = 'Running…';
      try {
        const hex = normHex(inp.value, b.answerBits);
        const res = await evalCircuit(b.processor, b.circuitId, hex);
        const bit = hexToBits(res, 1)[0];
        out.textContent = bit ? 'Output 1. That input cracks it.' : 'Output 0. Not this one.';
      } catch (e) {
        out.textContent = shortErr(e);
      }
    });
    card.append(h('div', { class: 'row' }, inp), run, out);
    return card;
  }
  const data = h('input', { placeholder: `Data input, 0 to ${2 ** Math.min(b.dataBits, 52) - 1}`, value: '12345' });
  const key = h('input', { class: 'wide', placeholder: `Key guess as hex, ${Math.ceil(b.answerBits / 8)} bytes (blank = all zeros)` });
  const run = h('button', {}, 'Compare locked vs unlocked');
  run.addEventListener('click', async () => {
    out.textContent = 'Running both chips…';
    try {
      const x = BigInt(data.value || '0');
      const keyHex = key.value.trim() ? normHex(key.value, b.answerBits) : (('0x' + '00'.repeat(Math.ceil(b.answerBits / 8))) as Hex);
      const xBits = intToBits(x, b.dataBits);
      const keyBits = hexToBits(keyHex, b.answerBits);
      const [locked, oracle, ci] = await Promise.all([
        evalCircuit(b.processor, b.circuitId, toHex([...xBits, ...keyBits])),
        evalCircuit(b.oracleProcessor, b.oracleId, toHex(xBits)),
        circuitInfo(b.oracleProcessor, b.oracleId),
      ]);
      const lo = hexToBits(locked, ci.nOut).join('');
      const or = hexToBits(oracle, ci.nOut).join('');
      out.textContent = `Locked chip with your key:  ${lo}\nUnlocked reference:         ${or}\n${lo === or ? 'Same output on this input.' : 'Different. That key is wrong.'}\n(Output bits, first bit on the left.)`;
    } catch (e) {
      out.textContent = shortErr(e);
    }
  });
  card.append(h('div', { class: 'row' }, data), h('div', { class: 'row' }, key), run, out);
  return card;
}

function normHex(v: string, bits: number): Hex {
  const s = v.trim().toLowerCase().replace(/^0x/, '');
  const want = Math.ceil(bits / 8) * 2;
  if (!/^[0-9a-f]*$/.test(s)) throw new Error('Use hex digits only (0-9, a-f).');
  if (s.length !== want) throw new Error(`Needs exactly ${want / 2} bytes (${want} hex digits). Got ${s.length} digits.`);
  return `0x${s}`;
}

// ---------- Attack lab: solve in the browser, then commit and reveal with a wallet ----------

interface Saved {
  answer: Hex;
  salt: Hex;
  commitBlock?: string;
}

const storeKey = (b: Bounty, who: Address) => `decap:${config().chainId}:${config().arena.toLowerCase()}:${b.id}:${who.toLowerCase()}`;
const loadSaved = (b: Bounty, who: Address): Saved | null => {
  try {
    return JSON.parse(localStorage.getItem(storeKey(b, who)) ?? 'null');
  } catch {
    return null;
  }
};
const save = (b: Bounty, who: Address, s: Saved) => localStorage.setItem(storeKey(b, who), JSON.stringify(s));

function attackLab(b: Bounty): HTMLElement {
  const card = h('div', { class: 'card' }, cardHead('h2', 'search', 'Attack lab'));
  const open = b.status === Status.OPEN && Number(b.deadline) > Date.now() / 1000;

  // 1. Solver
  const solveOut = h('div', { class: 'out' }, 'Not run yet.');
  const answer = h('input', { class: 'wide', placeholder: `Your answer as hex, ${Math.ceil(b.answerBits / 8)} bytes` });
  const approx = h('input', { type: 'checkbox', checked: true });
  const runBtn = h('button', {}, 'Run the SAT solver in my browser');
  const stopBtn = h('button', { class: 'ghost', disabled: true }, 'Stop');
  let worker: Worker | undefined;
  let timer: number | undefined;
  stopBtn.addEventListener('click', () => {
    worker?.terminate();
    worker = undefined;
    clearInterval(timer);
    solveOut.textContent = 'Stopped.';
    runBtn.disabled = false;
    stopBtn.disabled = true;
  });
  runBtn.addEventListener('click', async () => {
    runBtn.disabled = true;
    solveOut.textContent = 'Loading the chip design from the chain…';
    try {
      const known: [number, number][] = [];
      for (let i = 0; i < b.hintsRevealed; i++) known.push([i, Number((b.revealedBits >> BigInt(i)) & 1n)]);
      let req: SolveRequest;
      if (b.mode === Mode.OUTPUT_ONE) req = { kind: 'output-one', chip: await loadFlat(b.processor, b.circuitId), known };
      else {
        const [locked, oracle] = await Promise.all([loadFlat(b.processor, b.circuitId), loadFlat(b.oracleProcessor, b.oracleId)]);
        req = { kind: 'sat', locked, oracle, dataBits: b.dataBits, known, approx: approx.checked };
      }
      worker = new Worker(new URL('../solver.worker.ts', import.meta.url), { type: 'module' });
      const t0 = Date.now();
      timer = window.setInterval(() => {
        const sec = Math.round((Date.now() - t0) / 1000);
        solveOut.textContent =
          sec < 20
            ? `Solving… ${sec} s`
            : `Solving… ${sec} s
Big chips can take minutes. Stuck in a wallet app's browser? Some can't run the solver. Open this page in Chrome or Safari, solve it there, then paste the answer here.`;
      }, 500);
      stopBtn.disabled = false;
      const reply = await new Promise<SolveReply>((res) => {
        worker!.onmessage = (e: MessageEvent<SolveReply>) => res(e.data);
        worker!.onerror = (e) => res({ ok: false, error: e.message || 'The solver crashed (maybe out of memory).' });
        worker!.postMessage(req);
      });
      clearInterval(timer);
      worker.terminate();
      worker = undefined;
      if (!reply.ok) solveOut.textContent = `Solver error: ${reply.error}`;
      else if (!reply.answer) solveOut.textContent = 'No answer exists for this chip with these hints.';
      else {
        answer.value = toHex(reply.answer);
        const lines = [`Found an answer in ${(reply.ms / 1000).toFixed(1)} s.`];
        if (b.mode === Mode.MATCH_ORACLE) {
          lines.push(`${reply.dips} DIPs (inputs that tell candidate keys apart).`);
          lines.push(reply.exact ? 'The key is proven exact.' : `Approximate key: wrong on ${reply.wrong} of ${reply.tested} inputs tried.`);
        }
        lines.push('It is filled in below.');
        solveOut.textContent = lines.join('\n');
      }
    } catch (e) {
      clearInterval(timer);
      solveOut.textContent = shortErr(e);
    }
    runBtn.disabled = false;
    stopBtn.disabled = true;
  });

  card.append(
    cardHead('h3', 'key', 'Step 1. Find the answer', 'mint'),
    callout('bot', 'Our bot’s solver, running on your computer. Nothing is sent anywhere. Or type your own answer.'),
    b.mode === Mode.MATCH_ORACLE ? h('label', { class: 'row' }, approx, 'Fast mode (AppSAT-style). Much quicker on SARLock and Anti-SAT, but the key may be wrong on a few inputs.') : "",
    h('div', { class: 'row' }, runBtn, stopBtn),
    solveOut,
  );

  // 2. Commit and reveal
  const status = h('div', { class: 'out' });
  const commitBtn = h('button', {}, 'Commit');
  const revealBtn = h('button', {}, 'Reveal');
  const withdrawBtn = h('button', { class: 'ghost' }, 'Withdraw my winnings');
  const withdrawText = h('div', {});
  const withdrawNote = callout('trophy', withdrawText);
  withdrawNote.style.display = 'none';

  const refresh = async () => {
    const who = currentAccount();
    commitBtn.disabled = revealBtn.disabled = !open;
    withdrawBtn.style.display = 'none';
    withdrawBtn.className = 'ghost';
    withdrawNote.style.display = 'none';
    if (!who) {
      status.textContent = 'Connect a wallet to commit. You pay only gas.';
      return;
    }
    const [c, label, bal] = await Promise.all([commitOf(b.id, who), labelOf(who), balanceOf(who)]);
    const saved = loadSaved(b, who);
    if (saved && !answer.value) answer.value = saved.answer;
    const lines = [`Wallet ${who}, label: ${LABELS[label]}.`];
    if (c.blockNumber > 0n) {
      const now = await blockNumber();
      lines.push(`You committed at block ${c.blockNumber}. Now: block ${now}.`);
      if (now < c.blockNumber + 2n) lines.push('Wait 2 blocks after your commit, then reveal.');
      else if (now > c.blockNumber + 240n) lines.push('Your reveal window has closed (240 blocks). Commit again to try again.');
      else lines.push(`You can reveal until block ${c.blockNumber + 240n}.`);
      if (!saved) lines.push("This browser doesn't have the secret salt for that commit, so it can't reveal it here.");
    } else lines.push('No commit yet.');
    if (bal > 0n) {
      lines.push(`You have ${money(bal)} to withdraw.`);
      withdrawBtn.style.display = '';
      withdrawBtn.className = '';
      withdrawNote.style.display = '';
      withdrawText.replaceChildren(h('p', {}, h('b', {}, `You won ${money(bal)}. `), 'It is waiting in the arena. Tap "Withdraw my winnings" to send it to your wallet.'));
    }
    status.textContent = lines.join('\n');
  };

  commitBtn.addEventListener('click', () =>
    guarded(status, async () => {
      const who = currentAccount() ?? (await connect());
      const ans = normHex(answer.value, b.answerBits);
      const salt = toHexBytes(crypto.getRandomValues(new Uint8Array(32)));
      // Save the salt before sending, so a closed tab never loses it.
      save(b, who, { answer: ans, salt });
      const hash = keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }, { type: 'bytes32' }, { type: 'address' }], [b.id, ans, salt, who]));
      status.textContent = 'Confirm the commit in your wallet…';
      const r = await send(config().arena, ARENA_ABI, 'commit', [b.id, hash]);
      save(b, who, { answer: ans, salt, commitBlock: r.blockNumber.toString() });
      status.textContent = `Committed in block ${r.blockNumber}. Wait 2 blocks, then reveal.`;
    }).then(refresh),
  );

  revealBtn.addEventListener('click', () =>
    guarded(status, async () => {
      const who = currentAccount() ?? (await connect());
      const saved = loadSaved(b, who);
      if (!saved) throw new Error("This browser has no saved commit for this wallet. Commit first.");
      const c = await commitOf(b.id, who);
      if (c.blockNumber === 0n) throw new Error('No commit found on-chain for this wallet.');
      if ((await blockNumber()) < c.blockNumber + 2n) throw new Error('Too early. Wait 2 blocks after your commit.');
      if (b.mode === Mode.MATCH_ORACLE) {
        status.textContent = 'Checking your key on the arena’s challenge inputs first…';
        const xs = await challengeInputs(b.id, c.blockNumber, who);
        const [locked, oracle] = await Promise.all([loadFlat(b.processor, b.circuitId), loadFlat(b.oracleProcessor, b.oracleId)]);
        const lk = compile(locked);
        const or = compile(oracle);
        const key = hexToBits(saved.answer, b.answerBits);
        const bad = xs.filter((x) => {
          const xb = intToBits(x, b.dataBits);
          const want = or(xb);
          const got = lk([...xb, ...key]);
          return want.some((v, i) => v !== got[i]);
        }).length;
        if (bad > 0) throw new Error(`Your key fails ${bad} of ${xs.length} challenge inputs. Revealing would lose. Not sent.`);
      }
      status.textContent = 'Confirm the reveal in your wallet…';
      const r = await send(config().arena, ARENA_ABI, 'reveal', [b.id, saved.answer, saved.salt]);
      status.textContent = `Revealed in block ${r.blockNumber}. `;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    }),
  );

  withdrawBtn.addEventListener('click', () =>
    guarded(status, async () => {
      status.textContent = 'Confirm the withdraw in your wallet…';
      const r = await send(config().arena, ARENA_ABI, 'withdraw', []);
      withdrawText.replaceChildren(h('p', {}, h('b', {}, 'Sent. '), `The prize is in your wallet (block ${r.blockNumber}).`));
    }).then(refresh),
  );

  card.append(
    cardHead('h3', 'seal', 'Step 2. Claim it on chain', 'peach'),
    h(
      'p',
      { class: 'muted' },
      'Two steps, so nobody can copy your answer. Commit sends a sealed fingerprint of it. A few seconds later, Reveal sends the answer. Your secret stays in this browser until then.',
    ),
    answer,
    withdrawNote,
    open
      ? h('div', { class: 'row' }, commitBtn, revealBtn, withdrawBtn)
      : h('div', { class: 'row' }, h('span', { class: 'muted' }, 'This bounty is closed to new commits. '), withdrawBtn),
    status,
  );
  onAccountChange(() => void refresh().catch(() => undefined));
  void refresh().catch((e) => status.replaceChildren(errorBox(e)));
  return card;
}

function toHexBytes(u: Uint8Array): Hex {
  return `0x${[...u].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

async function guarded(out: HTMLElement, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    out.textContent = shortErr(e);
  }
}

// ---------- Bot run logs ----------

export interface RunLogLite {
  bot: string;
  version: string;
  chainId: number;
  bountyId: string;
  solver?: string;
  startedAt: string;
  outcome: string;
  exact?: boolean;
  steps: { at: string; step: string; detail: string; tx?: string; gasUsed?: string }[];
  explanation?: { by: string; text: string };
  llm?: { provider: string; model: string };
  decisions?: { at: string; text?: string; tool?: string; args?: unknown; result?: unknown }[];
  fallback?: string;
  spentWei?: string;
}

export async function loadRuns(): Promise<{ file: string; log: RunLogLite }[]> {
  try {
    const res = await fetch('./runs/index.json', { cache: 'no-store' });
    if (!res.ok) return [];
    const files = (await res.json()) as string[];
    const logs = await Promise.all(
      files.map(async (file) => {
        const r = await fetch(`./runs/${file}`, { cache: 'no-store' });
        return r.ok ? { file, log: (await r.json()) as RunLogLite } : null;
      }),
    );
    return logs.filter((x): x is { file: string; log: RunLogLite } => !!x && x.log.chainId === config().chainId);
  } catch {
    return [];
  }
}

function agentDecisions(log: RunLogLite): HTMLElement | string {
  const items = (log.decisions ?? []).map((d) =>
    h(
      'li',
      {},
      d.text ? h('span', {}, `Said: ${d.text.slice(0, 400)}`) : '',
      d.tool ? h('span', { class: 'mono' }, `${d.tool}(${d.args && Object.keys(d.args as object).length ? JSON.stringify(d.args) : ''}) → ${JSON.stringify(d.result ?? null).slice(0, 160)}`) : '',
    ),
  );
  if (!items.length) return '';
  return h('div', {}, h('h4', {}, `What the AI decided (${log.llm!.model}), ${items.length} steps`), h('ol', { class: 'log' }, items));
}

const botName = (bot: string) => (bot === 'decap-agent' ? 'Our LLM agent' : bot === 'decap-solver' ? 'Our SAT bot' : bot);

/** One plain line about a bot run, made from its log. */
function runSummary(log: RunLogLite): string {
  const solve = log.steps.map((s) => /in ([\d.]+) s\b/.exec(s.detail)?.[1]).find(Boolean);
  const when = new Date(log.startedAt).toUTCString().slice(5, 22) + ' UTC';
  const result =
    log.outcome === 'cracked' || log.outcome === 'pending'
      ? `${log.llm && log.fallback ? 'Cracked' : 'Cracked it'}${solve ? ` in ${solve} s` : ''}${log.exact === false ? ', with an almost-right key' : ''}.`
      : /held|timeout|time|no-answer/.test(log.outcome)
        ? 'Ran out of time. The chip held.'
        : log.outcome === 'error'
          ? 'Stopped with an error. Nothing was sent.'
          : log.outcome === 'dry-run'
            ? 'Practice run. Nothing was sent to the chain.'
            : log.outcome === 'running'
              ? 'Stopped before it finished.'
              : `Result: ${log.outcome}.`;
  const ai = log.llm ? (log.fallback ? ' The AI was offline, so it handed over to the fixed-rule run below.' : ' The AI made every decision.') : '';
  return `${when}. ${result}${ai}`;
}

async function runLogs(b: Bounty): Promise<HTMLElement> {
  const card = h('div', { class: 'card' }, cardHead('h2', 'bot', 'Bot runs on this bounty', 'mint'));
  const runs = (await loadRuns()).filter((r) => r.log.bountyId === b.id.toString());
  if (!runs.length) {
    card.append(h('p', { class: 'muted' }, 'No bot runs published for this bounty yet.'));
    return card;
  }
  const practice = runs.filter((r) => (r.log.outcome === 'dry-run' || r.log.outcome === 'running') && !r.log.steps.some((st) => st.tx));
  const misses = runs.filter((r) => r.log.outcome === 'no-answer' && !r.log.steps.some((st) => st.tx));
  const real = runs.filter((r) => !practice.includes(r) && !misses.includes(r));
  const runView = ({ file, log }: { file: string; log: RunLogLite }) => {
    const aiWrote = log.explanation && !log.explanation.by.startsWith('template');
    return h(
        'div',
        { class: 'run' },
        h('h3', {}, botName(log.bot)),
        h('p', {}, runSummary(log)),
        h(
          'details',
          {},
          h('summary', {}, 'Show the details'),
          h(
            'div',
            { class: 'table-wrap log' },
            h(
              'table',
              {},
              h('tbody', {}, log.steps.map((s) => h('tr', {}, h('td', {}, s.step), h('td', {}, s.detail), h('td', {}, s.tx ? tx(s.tx) : '', s.gasUsed ? h('div', { class: 'muted' }, `${s.gasUsed} gas`) : null)))),
            ),
          ),
          log.llm ? agentDecisions(log) : '',
          log.explanation ? h('p', {}, h('b', {}, aiWrote ? 'In the AI’s own words: ' : 'Summary: '), log.explanation.text) : '',
          h('p', {}, h('a', { href: `./runs/${file}`, target: '_blank' }, 'Full log (JSON)')),
        ),
      );
  };
  card.append(...real.map(runView));
  if (misses.length)
    card.append(h('details', { class: 'practice' }, h('summary', {}, `${misses.length} earlier ${misses.length === 1 ? 'try' : 'tries'} that ran out of time`), ...misses.map(runView)));
  if (practice.length)
    card.append(h('details', { class: 'practice' }, h('summary', {}, `${practice.length} practice ${practice.length === 1 ? 'run' : 'runs'}, which sent nothing`), ...practice.map(runView)));
  return card;
}

/**
 * DECAP concept page: the arena as a microscope over an acid bath. Reads the live arena.
 * The featured chip sits under the eyepiece; every bounty is a glass slide on the light table.
 */
import { allBounties, Status, type Bounty } from '../chain';
import { chipInfo, config, loadConfig } from '../config';
import { loadFlat } from '../netlists';
import { layoutDie, type DieLayout } from './die';
import { paintPackage, type PackageView } from './package';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const okb = (wei: bigint) => `${(Number(wei) / 1e18).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')} OKB`;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

interface Spec {
  b: Bounty;
  name: string;
  scheme: string;
  layout: DieLayout;
  view: PackageView;
}

function etchOf(b: Bounty): number {
  if (b.status === Status.CRACKED || b.status === Status.PENDING) return 1;
  if (!b.answerBits) return 0;
  return Math.min(1, b.hintsRevealed / b.answerBits);
}

function winnerMark(b: Bounty): string | undefined {
  if (b.status !== Status.CRACKED && b.status !== Status.PENDING) return undefined;
  const bot = config().bots[b.winner.toLowerCase()];
  return `${bot ? (bot.kind === 'llm-agent' ? 'LLM AGENT' : 'SAT BOT') : 'HUMAN'} ${short(b.winner)}`;
}

function statusLine(b: Bounty): string {
  if (b.status === Status.CRACKED) return `Cracked. ${winnerMark(b)!.split(' ')[0] === 'HUMAN' ? 'A person' : 'Our bot'} took it.`;
  if (b.status === Status.PENDING) return 'Answer revealed. Payout is waiting.';
  if (b.status === Status.SURVIVED) return 'Survived. Nobody broke it.';
  if (b.hintCount && b.hintsLate) return `Sealed. Hints stopped at ${b.hintsRevealed}.`;
  if (b.hintCount) return `${b.hintsRevealed} of ${b.answerBits} bits exposed.`;
  return 'Sealed. No hints.';
}

async function main() {
  await loadConfig();
  const bounties = await allBounties();
  const specs: Spec[] = [];
  await Promise.all(
    bounties.map(async (b) => {
      const info = chipInfo(b.processor, b.circuitId);
      const layout = layoutDie(await loadFlat(b.processor, b.circuitId));
      const name = info?.name ?? `circuit ${b.circuitId}`;
      specs.push({
        b,
        name,
        scheme: info?.scheme ?? 'Unknown scheme',
        layout,
        view: {
          layout,
          name,
          etch: etchOf(b),
          mark: `DECAP ${name.toUpperCase()}\nNAND ${layout.gates}  #${b.id}`,
          winnerMark: winnerMark(b),
          seed: Number(b.id) * 7919 + Number(b.circuitId),
        },
      });
    }),
  );
  specs.sort((p, q) => Number(q.b.id - p.b.id));
  // Featured: the open bounty with live hints, else the newest open one.
  const featured =
    specs.find((s) => s.b.status === Status.OPEN && s.b.hintCount > 0 && !s.b.hintsLate) ?? specs.find((s) => s.b.status === Status.OPEN) ?? specs[0]!;
  hero(featured);
  tray(specs);
  document.body.classList.add('ready');
}

function hero(s: Spec) {
  const b = s.b;
  $('h-name').textContent = s.name;
  $('h-scheme').textContent = `${s.scheme}. ${s.layout.gates.toLocaleString()} NAND gates, ${s.layout.nIn + s.layout.nOut} pins.`;
  $('h-bits').textContent = `${b.hintsRevealed}`;
  $('h-of').textContent = `of ${b.answerBits} answer bits exposed`;
  $('h-prize').textContent = okb(b.prize);
  $('h-go').setAttribute('href', `./#/b/${b.id}`);
  const tick = () => {
    if (!b.hintCount || b.hintsLate || b.hintsRevealed >= b.hintCount) {
      $('h-next').textContent = b.hintsLate ? 'stopped' : 'none';
      return;
    }
    const due = Number(b.start) + (b.hintsRevealed + 1) * b.hintInterval;
    const left = due - Date.now() / 1000;
    const m = Math.max(0, Math.floor(left / 60));
    const sec = Math.max(0, Math.floor(left % 60));
    $('h-next').textContent = left > 0 ? `${m}:${String(sec).padStart(2, '0')}` : 'any second';
  };
  tick();
  setInterval(tick, 1000);

  const cv = $<HTMLCanvasElement>('scope');
  const ctx = cv.getContext('2d')!;
  const dpr = Math.min(2, devicePixelRatio || 1);
  const size = () => {
    const css = cv.clientWidth;
    cv.width = css * dpr;
    cv.height = css * dpr;
  };
  size();
  addEventListener('resize', size);
  let pan = { x: 0, y: 0 };
  cv.addEventListener('pointermove', (e) => {
    const r = cv.getBoundingClientRect();
    pan = { x: ((e.clientX - r.left) / r.width - 0.5) * -0.16, y: ((e.clientY - r.top) / r.height - 0.5) * -0.16 };
  });
  cv.addEventListener('pointerleave', () => (pan = { x: 0, y: 0 }));
  const t0 = performance.now();
  let px = 0;
  let py = 0;
  const frame = (now: number) => {
    const t = (now - t0) / 1000;
    const W = cv.width;
    px += (pan.x - px) * 0.06;
    py += (pan.y - py) * 0.06;
    ctx.save();
    ctx.clearRect(0, 0, W, W);
    ctx.beginPath();
    ctx.arc(W / 2, W / 2, W / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#1a191d';
    ctx.fillRect(0, 0, W, W);
    paintPackage(ctx, s.view, W / 2 + px * W, W / 2 + py * W, W * 2.1, reduced ? 0 : t);
    // Reticle
    ctx.strokeStyle = 'rgba(238, 241, 238, 0.35)';
    ctx.lineWidth = dpr;
    ctx.beginPath();
    ctx.moveTo(W * 0.5, W * 0.08);
    ctx.lineTo(W * 0.5, W * 0.92);
    ctx.moveTo(W * 0.08, W * 0.5);
    ctx.lineTo(W * 0.92, W * 0.5);
    for (let i = -8; i <= 8; i++) {
      const x = W * 0.5 + i * W * 0.025;
      const len = i % 4 === 0 ? W * 0.018 : W * 0.009;
      ctx.moveTo(x, W * 0.5 - len);
      ctx.lineTo(x, W * 0.5 + len);
    }
    ctx.stroke();
    // Lens falloff
    const g = ctx.createRadialGradient(W / 2, W / 2, W * 0.34, W / 2, W / 2, W * 0.5);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.85)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, W);
    ctx.restore();
    if (!reduced) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function tray(specs: Spec[]) {
  const root = $('tray');
  specs.forEach((s, i) => {
    const b = s.b;
    const a = document.createElement('a');
    a.className = `slide s-${Status[b.status].toLowerCase()}`;
    a.href = `./#/b/${b.id}`;
    a.style.setProperty('--tilt', `${((i * 37) % 7) - 3}deg`);
    a.innerHTML = `
      <span class="label">
        <span class="l-name"></span>
        <span class="l-scheme"></span>
        <span class="l-prize"></span>
        <span class="l-status"></span>
      </span>
      <canvas class="sample" width="520" height="260" aria-hidden="true"></canvas>`;
    a.querySelector('.l-name')!.textContent = s.name;
    a.querySelector('.l-scheme')!.textContent = s.scheme;
    a.querySelector('.l-prize')!.textContent = `${okb(b.prize)}${b.nftDeposited ? ' and the chip' : ''}`;
    a.querySelector('.l-status')!.textContent = statusLine(b);
    a.setAttribute('aria-label', `Bounty ${b.id}, ${s.name}. ${statusLine(b)} Prize ${okb(b.prize)}.`);
    root.append(a);
    const cv = a.querySelector('canvas')!;
    const ctx = cv.getContext('2d')!;
    paintPackage(ctx, s.view, cv.width / 2, cv.height / 2, cv.height * 0.74, 0);
  });
}

main().catch((e) => {
  $('h-name').textContent = 'The chain did not answer';
  $('h-scheme').textContent = `Reload to try again. (${String(e?.message ?? e).slice(0, 120)})`;
});

/**
 * The chip as a physical package (black epoxy, real pin count), with the acid etch window.
 * The etch opens as answer bits become public: none exposed = sealed, all exposed or cracked =
 * fully decapped. The ragged edge bubbles slowly, because the acid is still working.
 */
import { DIE, paintDie, rng, type DieLayout } from './die';

export const EPOXY = '#232127';
const LEAD = '#b9bcb6';
const BURN = '#8a5a2b';

export interface PackageView {
  layout: DieLayout;
  name: string;
  /** 0..1, how much of the die the acid has opened. */
  etch: number;
  /** Laser-marked into the epoxy, then into the metal once cracked. */
  mark: string;
  winnerMark?: string;
  seed: number;
}

export function pinsOf(L: DieLayout): number {
  const p = L.nIn + L.nOut;
  return p <= 20 ? Math.ceil(p / 2) * 2 : Math.ceil(p / 4) * 4;
}

/**
 * Paints the package centred at (cx, cy) with body side `body`. `t` is time in seconds (for the
 * bubbling edge). Returns nothing; draws into ctx.
 */
export function paintPackage(ctx: CanvasRenderingContext2D, v: PackageView, cx: number, cy: number, body: number, t: number): void {
  const pins = pinsOf(v.layout);
  const dip = pins <= 20;
  const w = dip ? body * 0.62 : body;
  const h = body;
  const x0 = cx - w / 2;
  const y0 = cy - h / 2;
  // Leads
  ctx.fillStyle = LEAD;
  const sides = dip ? 2 : 4;
  const perSide = pins / sides;
  const leadLen = body * 0.07;
  const span = (dip ? h : w) * 0.84;
  const step = span / perSide;
  const lw = Math.max(1, step * 0.45);
  for (let s = 0; s < sides; s++) {
    for (let i = 0; i < perSide; i++) {
      const u = -span / 2 + step * (i + 0.5);
      if (dip) {
        const x = s === 0 ? x0 - leadLen : x0 + w;
        ctx.fillRect(x, cy + u - lw / 2, leadLen, lw);
      } else if (s === 0) ctx.fillRect(cx + u - lw / 2, y0 - leadLen, lw, leadLen);
      else if (s === 1) ctx.fillRect(x0 + w, cy + u - lw / 2, leadLen, lw);
      else if (s === 2) ctx.fillRect(cx - u - lw / 2, y0 + h, lw, leadLen);
      else ctx.fillRect(x0 - leadLen, cy - u - lw / 2, leadLen, lw);
    }
  }
  // Epoxy body
  ctx.fillStyle = EPOXY;
  ctx.fillRect(x0, y0, w, h);
  // Pin-1 dimple
  ctx.fillStyle = '#18171b';
  ctx.beginPath();
  ctx.arc(x0 + body * 0.09, y0 + body * 0.09, body * 0.03, 0, Math.PI * 2);
  ctx.fill();

  const dieSize = Math.min(w, h) * 0.56;
  const dx = cx - dieSize / 2;
  const dy = cy - dieSize / 2;

  if (v.etch <= 0) {
    laser(ctx, v.mark, cx, cy, body);
    return;
  }
  // Etch window: a ragged blob that grows with the exposed fraction.
  const r = (0.12 + 0.88 * Math.sqrt(v.etch)) * dieSize * 0.78;
  const rand = rng(v.seed);
  const k = 7 + Math.floor(rand() * 5);
  const phase = Array.from({ length: 4 }, () => rand() * Math.PI * 2);
  const blob = (scale: number) => {
    ctx.beginPath();
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      const wob =
        0.08 * Math.sin(a * k + phase[0]! + t * 0.35) +
        0.05 * Math.sin(a * (k + 4) + phase[1]! - t * 0.5) +
        0.03 * Math.sin(a * 23 + phase[2]! + t * 1.3);
      const rr = r * scale * (1 + (v.etch >= 1 ? 0 : wob));
      const px = cx + Math.cos(a) * rr;
      const py = cy + Math.sin(a) * rr;
      if (i) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    }
    ctx.closePath();
  };
  if (v.etch >= 1) {
    // Fully decapped: the whole cavity is open.
    ctx.save();
    ctx.beginPath();
    ctx.rect(dx - dieSize * 0.12, dy - dieSize * 0.12, dieSize * 1.24, dieSize * 1.24);
    ctx.clip();
    ctx.fillStyle = BURN;
    ctx.fillRect(dx - dieSize * 0.12, dy - dieSize * 0.12, dieSize * 1.24, dieSize * 1.24);
    paintDie(ctx, v.layout, dx, dy, dieSize);
    ctx.restore();
    if (v.winnerMark) etchedText(ctx, v.winnerMark, cx, dy + dieSize * 0.935, dieSize);
    laser(ctx, v.mark, cx, y0 + h * 0.93, body, true);
    return;
  }
  // Burnt rim, then the die through the hole.
  ctx.fillStyle = BURN;
  blob(1.07);
  ctx.fill();
  ctx.save();
  blob(1);
  ctx.clip();
  paintDie(ctx, v.layout, dx, dy, dieSize);
  ctx.restore();
  laser(ctx, v.mark, cx, y0 + h * 0.93, body, true);
}

function laser(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, body: number, small = false): void {
  ctx.fillStyle = 'rgba(214, 214, 208, 0.62)';
  ctx.font = `600 ${Math.max(9, body * (small ? 0.055 : 0.09))}px "Big Shoulders Display", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = small ? [text.split('\n')[0]!] : text.split('\n');
  lines.forEach((l, i) => ctx.fillText(l, cx, cy + (i - (lines.length - 1) / 2) * body * 0.11));
}

function etchedText(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, die: number): void {
  ctx.fillStyle = DIE.gold;
  ctx.font = `${Math.max(8, die * 0.05)}px "Silkscreen", monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy);
}

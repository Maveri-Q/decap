/**
 * Draws a chip's die from its real netlist: every NAND gate is a cell, every wire a metal trace,
 * every pin a bond pad. Cells are placed in rows by logic depth, the way a simple place-and-route
 * tool would lay out standard cells. Nothing here is decoration: more gates, more cells.
 */
import type { Netlist } from '../../../chips/src/netlist';

export const DIE = {
  substrate: '#3b3f22',
  oxide: '#6e7837',
  poly: '#e2a3b8',
  gold: '#d6b45c',
  film: '#3bb3a9',
  violet: '#5d4497',
  pad: '#e9cf86',
};

const BLOCK_TINTS = ['#6e7837', '#5f6f3c', '#7a7a3a', '#56693f', '#6b6a34', '#62733a'];

export interface Block {
  x: number;
  y: number;
  w: number;
  h: number;
  rows: number;
  tint: number;
}

export interface DieLayout {
  /** Cell centres in die units (0..1). */
  x: Float32Array;
  y: Float32Array;
  a: Int32Array;
  b: Int32Array;
  depth: Int32Array;
  maxDepth: number;
  nIn: number;
  nOut: number;
  gates: number;
  /** Signal index -> gate index (or -1 for inputs/constants). */
  outGate: Int32Array;
  blocks: Block[];
  block: Int32Array;
}

export function layoutDie(n: Netlist): DieLayout {
  const g = n.elements.length;
  const S = 2 + n.nIn + g;
  const sigDepth = new Int32Array(S);
  const a = new Int32Array(g);
  const b = new Int32Array(g);
  const depth = new Int32Array(g);
  let maxDepth = 0;
  n.elements.forEach((e, i) => {
    if (e.op !== 'NAND') return;
    a[i] = e.a;
    b[i] = e.b;
    const d = Math.max(sigDepth[e.a]!, sigDepth[e.b]!) + 1;
    depth[i] = d;
    sigDepth[2 + n.nIn + i] = d;
    if (d > maxDepth) maxDepth = d;
  });
  // Floorplan: gates sorted by depth fill a grid of blocks (like macros), with routing channels
  // between blocks. Inside each block, cells sit in rows that snake back and forth.
  const order = Array.from({ length: g }, (_, i) => i).sort((p, q) => depth[p]! - depth[q]! || p - q);
  const B = Math.max(1, Math.min(4, Math.round(Math.sqrt(g / 70))));
  const nBlocks = B * B;
  const perBlock = Math.ceil(g / nBlocks);
  const inner = 0.8;
  const gap = B > 1 ? 0.035 : 0;
  const bw = (inner - gap * (B - 1)) / B;
  const blocks: Block[] = [];
  for (let k = 0; k < nBlocks; k++) {
    const r = Math.floor(k / B);
    let c = k % B;
    if (r % 2) c = B - 1 - c;
    blocks.push({ x: 0.1 + c * (bw + gap), y: 0.1 + r * (bw + gap), w: bw, h: bw, rows: 1, tint: k });
  }
  const x = new Float32Array(g);
  const y = new Float32Array(g);
  const block = new Int32Array(g);
  for (let k = 0; k < nBlocks; k++) {
    const members = order.slice(k * perBlock, (k + 1) * perBlock);
    if (!members.length) continue;
    const bl = blocks[k]!;
    const cols = Math.max(2, Math.ceil(Math.sqrt(members.length * 2.2)));
    const rows = Math.ceil(members.length / cols);
    bl.rows = rows;
    members.forEach((gi, m) => {
      const r = Math.floor(m / cols);
      let c = m % cols;
      if (r % 2) c = cols - 1 - c;
      x[gi] = bl.x + (bl.w * (c + 0.5)) / cols;
      y[gi] = bl.y + (bl.h * (r + 0.5)) / rows;
      block[gi] = k;
    });
  }
  const outGate = new Int32Array(S).fill(-1);
  for (let i = 0; i < g; i++) outGate[2 + n.nIn + i] = i;
  return { x, y, a, b, depth, maxDepth, nIn: n.nIn, nOut: n.nOut, gates: g, outGate, blocks, block };
}

/** Pin pads around the die edge: inputs first, then outputs. Returns die-unit positions. */
export function padPositions(L: DieLayout): { x: number; y: number }[] {
  const n = L.nIn + L.nOut;
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const s = Math.floor(t * 4);
    const u = 0.08 + 0.84 * ((t * 4) % 1);
    out.push(s === 0 ? { x: u, y: 0.035 } : s === 1 ? { x: 0.965, y: u } : s === 2 ? { x: 1 - u, y: 0.965 } : { x: 0.035, y: 1 - u });
  }
  return out;
}

/** Paints the die into a square of side `size` at (ox, oy). */
export function paintDie(ctx: CanvasRenderingContext2D, L: DieLayout, ox: number, oy: number, size: number): void {
  const X = (v: number) => ox + v * size;
  const Y = (v: number) => oy + v * size;
  ctx.fillStyle = DIE.substrate;
  ctx.fillRect(ox, oy, size, size);
  // Seal ring
  ctx.strokeStyle = DIE.gold;
  ctx.lineWidth = Math.max(1, size * 0.006);
  ctx.strokeRect(X(0.015), Y(0.015), size * 0.97, size * 0.97);
  // Blocks: each has its own oxide tint (layer thickness differs across a real die), with
  // power rails (gold) between cell rows.
  for (const bl of L.blocks) {
    ctx.fillStyle = BLOCK_TINTS[bl.tint % BLOCK_TINTS.length]!;
    ctx.fillRect(X(bl.x), Y(bl.y), bl.w * size, bl.h * size);
    ctx.fillStyle = DIE.gold;
    ctx.globalAlpha = 0.75;
    const rail = Math.max(0.6, (bl.h * size) / bl.rows / 7);
    for (let r = 0; r <= bl.rows; r++) ctx.fillRect(X(bl.x), Y(bl.y + (bl.h * r) / bl.rows) - rail / 2, bl.w * size, rail);
    ctx.globalAlpha = 1;
  }
  const pads = padPositions(L);
  const posOf = (sig: number): [number, number] | null => {
    const gi = L.outGate[sig]!;
    if (gi >= 0) return [L.x[gi]!, L.y[gi]!];
    if (sig >= 2 && sig < 2 + L.nIn) return [pads[sig - 2]!.x, pads[sig - 2]!.y];
    return null;
  };
  // Metal 2 (vertical, teal) then metal 1 (horizontal, gold): Manhattan routes to each input.
  const thin = Math.max(0.35, size / 1600);
  ctx.lineWidth = thin;
  for (const [layer, colour, alpha] of [
    [0, DIE.film, 0.5],
    [1, DIE.gold, 0.55],
  ] as const) {
    ctx.strokeStyle = colour;
    ctx.globalAlpha = alpha * 0.7;
    ctx.beginPath();
    for (let i = 0; i < L.gates; i++) {
      for (const s of [L.a[i]!, L.b[i]!]) {
        const p = posOf(s);
        if (!p) continue;
        if (layer === 0) {
          ctx.moveTo(X(p[0]), Y(p[1]));
          ctx.lineTo(X(p[0]), Y(L.y[i]!));
        } else {
          ctx.moveTo(X(p[0]), Y(L.y[i]!));
          ctx.lineTo(X(L.x[i]!), Y(L.y[i]!));
        }
      }
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // Cells: polysilicon gates. Deep logic (last stages) shows violet interference.
  for (let i = 0; i < L.gates; i++) {
    const bl = L.blocks[L.block[i]!]!;
    const rowH = (bl.h * size) / bl.rows;
    const cols = Math.max(2, Math.ceil(Math.sqrt((L.gates / L.blocks.length) * 2.2)));
    const cw = ((bl.w * size) / cols) * 0.72;
    const deep = L.depth[i]! / Math.max(1, L.maxDepth);
    ctx.fillStyle = deep > 0.85 ? DIE.violet : DIE.poly;
    ctx.fillRect(X(L.x[i]!) - cw / 2, Y(L.y[i]!) - rowH * 0.3, cw, rowH * 0.6);
  }
  // Bond pads
  const pad = Math.max(2, size * 0.022);
  ctx.fillStyle = DIE.pad;
  for (const p of pads) ctx.fillRect(X(p.x) - pad / 2, Y(p.y) - pad / 2, pad, pad);
}

/** Small seeded noise, so each chip etches with its own ragged edge. */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

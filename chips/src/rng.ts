/**
 * Deterministic RNG from a seed string, so a chip can be regenerated exactly from its seed.
 * Seeds for real bounties MUST be fresh secret randomness (see newSeed()); the seed is
 * the defender's secret until the bounty ends.
 */
import { randomBytes } from 'node:crypto';
import { keccak256 } from './keccak.js';
import { bytesToHex } from './netlist.js';

export class Rng {
  private a: number;
  private b: number;
  private c: number;
  private d: number;

  constructor(seed: string) {
    const h = keccak256(new TextEncoder().encode(seed));
    const w = (i: number) => (h[i]! | (h[i + 1]! << 8) | (h[i + 2]! << 16) | (h[i + 3]! << 24)) >>> 0;
    this.a = w(0);
    this.b = w(4);
    this.c = w(8);
    this.d = w(12) | 1;
    for (let i = 0; i < 16; i++) this.u32();
  }

  /** sfc32 */
  u32(): number {
    const t = (((this.a + this.b) >>> 0) + this.d) >>> 0;
    this.d = (this.d + 1) >>> 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) >>> 0;
    this.c = ((this.c << 21) | (this.c >>> 11)) >>> 0;
    this.c = (this.c + t) >>> 0;
    return t;
  }

  /** Uniform integer in [0, n). */
  int(n: number): number {
    if (n <= 0) throw new Error('int(n) needs n > 0');
    const limit = Math.floor(0x100000000 / n) * n;
    let x: number;
    do x = this.u32();
    while (x >= limit);
    return x % n;
  }

  bit(): number {
    return this.u32() & 1;
  }

  bits(n: number): number[] {
    return Array.from({ length: n }, () => this.bit());
  }

  shuffle<T>(xs: T[]): T[] {
    for (let i = xs.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [xs[i], xs[j]] = [xs[j]!, xs[i]!];
    }
    return xs;
  }

  pick<T>(xs: readonly T[]): T {
    return xs[this.int(xs.length)]!;
  }
}

/** A fresh 32-byte secret seed (hex). */
export function newSeed(): string {
  return bytesToHex(randomBytes(32));
}

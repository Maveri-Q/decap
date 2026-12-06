/** Keccak-256 (Ethereum variant, pre-NIST padding 0x01). Dependency-free, used for commitments. */

const RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
const ROT = [
  [0, 36, 3, 41, 18],
  [1, 44, 10, 45, 2],
  [62, 6, 43, 15, 61],
  [28, 55, 25, 21, 56],
  [27, 20, 39, 8, 14],
];
const M = (1n << 64n) - 1n;
const rol = (x: bigint, n: number) => (n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & M);

function f(A: bigint[][]): bigint[][] {
  for (const rc of RC) {
    const C = A.map((col) => col[0]! ^ col[1]! ^ col[2]! ^ col[3]! ^ col[4]!);
    const D = C.map((_, x) => C[(x + 4) % 5]! ^ rol(C[(x + 1) % 5]!, 1));
    A = A.map((col, x) => col.map((v) => v ^ D[x]!));
    const B = [0, 1, 2, 3, 4].map(() => [0n, 0n, 0n, 0n, 0n]);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) B[y]![(2 * x + 3 * y) % 5] = rol(A[x]![y]!, ROT[x]![y]!);
    A = [0, 1, 2, 3, 4].map((x) =>
      [0, 1, 2, 3, 4].map((y) => B[x]![y]! ^ (~B[(x + 1) % 5]![y]! & M & B[(x + 2) % 5]![y]!)),
    );
    A[0]![0] = A[0]![0]! ^ rc;
  }
  return A;
}

export function keccak256(data: Uint8Array): Uint8Array {
  const rate = 136;
  const len = data.length + 1;
  const padded = new Uint8Array(len + ((rate - (len % rate)) % rate));
  padded.set(data);
  padded[data.length] = 0x01;
  padded[padded.length - 1]! |= 0x80;
  let A = [0, 1, 2, 3, 4].map(() => [0n, 0n, 0n, 0n, 0n]);
  for (let off = 0; off < padded.length; off += rate) {
    for (let j = 0; j < rate / 8; j++) {
      let lane = 0n;
      for (let k = 7; k >= 0; k--) lane = (lane << 8n) | BigInt(padded[off + 8 * j + k]!);
      A[j % 5]![Math.floor(j / 5)] = A[j % 5]![Math.floor(j / 5)]! ^ lane;
    }
    A = f(A);
  }
  const out = new Uint8Array(32);
  for (let j = 0; j < 4; j++) {
    let lane = A[j % 5]![Math.floor(j / 5)]!;
    for (let k = 0; k < 8; k++) {
      out[8 * j + k] = Number(lane & 0xffn);
      lane >>= 8n;
    }
  }
  return out;
}

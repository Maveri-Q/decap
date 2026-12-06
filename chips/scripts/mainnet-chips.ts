/**
 * Generates the REAL mainnet chips with fresh secret seeds, for go-live.
 * Usage (from chips/): npx tsx scripts/mainnet-chips.ts
 *
 * Writes ../secrets/mainnet/<name>.json. That folder is git-ignored: it holds the answers, seeds
 * and hint salts. Keep a backup copy offline until every bounty has ended. Losing it means hints
 * can't be released and seeds can't be revealed afterwards.
 *
 * Refuses to overwrite: once a chip is taped out, its secrets must never change.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  bytesToHex,
  encode,
  generateAntiSat,
  generateCrackme,
  generateCrunchy,
  generateLocked,
  generateOracle,
  generateSarlock,
  newSeed,
  packBits,
  type Chip,
} from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '../../secrets/mainnet');
mkdirSync(out, { recursive: true });

function write(name: string, seed: string | null, chip: Chip, hints: boolean) {
  const file = resolve(out, `${name}.json`);
  if (existsSync(file)) {
    console.log(`${name}: already exists, kept as is`);
    return;
  }
  const secret = {
    name,
    family: chip.metadata.family,
    netlist: bytesToHex(encode(chip.netlist.elements)),
    nIn: chip.netlist.nIn,
    nOut: chip.netlist.nOut,
    gateCount: chip.metadata.gateCount,
    answerBits: chip.metadata.answerBits,
    dataBits: chip.metadata.dataBits ?? 0,
    solution: bytesToHex(packBits(chip.solution)),
    solutionBits: chip.solution,
    seed,
    seedCommitment: chip.metadata.seedCommitment,
    // One random salt per answer bit, for hint release (empty = no hints).
    hintSalts: hints ? chip.solution.map(() => '0x' + randomBytes(32).toString('hex')) : [],
  };
  writeFileSync(file, JSON.stringify(secret, null, 2) + '\n', { flag: 'wx' });
  console.log(`${name}: ${chip.metadata.gateCount} gates, ${chip.metadata.answerBits} answer bits${hints ? ', with hint salts' : ''}`);
}

const s = () => newSeed();
// The unlocked reference ALU has no secret.
write('oracle', null, generateOracle(), false);
{
  const seed = s();
  write('crackme12', seed, generateCrackme(seed, { width: 12 }), false);
}
{
  const seed = s();
  write('crackme32', seed, generateCrackme(seed, { width: 32 }), false);
}
{
  const seed = s();
  write('locked16', seed, generateLocked(seed, { keyBits: 16 }), false);
}
{
  const seed = s();
  write('sarlock', seed, generateSarlock(seed, { rllBits: 16, sarBits: 16 }), false);
}
{
  const seed = s();
  write('antisat', seed, generateAntiSat(seed, { rllBits: 16, n: 16 }), false);
}
{
  const seed = s();
  write('crunchy7', seed, generateCrunchy(seed, { rounds: 7 }), true);
}
{
  // Second 7-round chip, posted 2026-12-06 with 30-minute hints after crunchy7's hints stopped
  // (the first hint went out late). Fresh seed, so nothing carries over from crunchy7.
  const seed = s();
  write('crunchy7b', seed, generateCrunchy(seed, { rounds: 7 }), true);
}
console.log(`\nSecrets are in ${out}. Back this folder up offline. Never commit or share it.`);

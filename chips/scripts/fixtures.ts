/**
 * Writes chip fixtures for the Solidity tests (contracts/test/fixtures/*.json).
 * Usage: npx tsx scripts/fixtures.ts
 * Fixtures use fixed test seeds. They are NOT for real bounties: real seeds come from newSeed().
 */
import { mkdirSync, writeFileSync } from 'node:fs';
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
  packBits,
  type Chip,
} from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '../../contracts/test/fixtures');
mkdirSync(out, { recursive: true });

function write(name: string, chip: Chip) {
  const wrong = [...chip.solution];
  wrong[0] = 1 - (wrong[0] ?? 0);
  const fixture = {
    family: chip.metadata.family,
    netlist: bytesToHex(encode(chip.netlist.elements)),
    nIn: chip.netlist.nIn,
    nOut: chip.netlist.nOut,
    gateCount: chip.metadata.gateCount,
    answerBits: chip.metadata.answerBits,
    dataBits: chip.metadata.dataBits ?? 0,
    solution: bytesToHex(packBits(chip.solution)),
    solutionBits: chip.solution,
    wrongAnswer: bytesToHex(packBits(wrong)),
    seedCommitment: chip.metadata.seedCommitment,
  };
  writeFileSync(resolve(out, `${name}.json`), JSON.stringify(fixture, null, 2) + '\n');
  console.log(`${name}: ${chip.metadata.gateCount} gates, ${chip.metadata.answerBits} answer bits`);
}

write('crackme32', generateCrackme('fixture-crackme', { width: 32 }));
write('crackme8', generateCrackme('fixture-crackme8', { width: 8 }));
write('crackme12', generateCrackme('fixture-crackme12', { width: 12 }));
write('oracle', generateOracle());
write('locked16', generateLocked('fixture-locked', { keyBits: 16 }));
write('crunchy4', generateCrunchy('fixture-crunchy', { rounds: 4 }));
write('sarlock', generateSarlock('fixture-sarlock', { rllBits: 16, sarBits: 16 }));
write('antisat', generateAntiSat('fixture-antisat', { rllBits: 16, n: 16 }));

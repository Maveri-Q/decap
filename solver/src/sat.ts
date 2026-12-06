/** Node entry for the SAT layer: loads minisat.js from node_modules. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setMiniSatSource } from './satCore.js';

const require = createRequire(import.meta.url);
const path = require.resolve('logic-solver/minisat.js');
setMiniSatSource(() => readFileSync(path, 'utf8'));

export * from './satCore.js';

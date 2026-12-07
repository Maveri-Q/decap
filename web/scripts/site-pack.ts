/**
 * Packs web/dist for DeWEB: cuts every file into 24,000-byte pieces (SiteRegistry's chunk size)
 * and writes a manifest that contracts/script/PublishSite.s.sol reads.
 *
 *   npm run build && npx tsx scripts/site-pack.ts
 *
 * Output: contracts/site/manifest.json and contracts/site/chunks/<file>_<chunk>.bin
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CHUNK = 24_000;
const MAX_FILE = 350 * CHUNK; // SiteRegistry refuses reads above 8.4 MB

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
  png: 'image/png',
  ico: 'image/x-icon',
};

const here = fileURLToPath(new URL('.', import.meta.url));
const dist = join(here, '..', 'dist');
const out = join(here, '..', '..', 'contracts', 'site');

const files: { path: string; type: string; sha: string; size: number; chunks: number }[] = [];
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'chunks'), { recursive: true });

const walk = (d: string) => {
  for (const name of readdirSync(d).sort()) {
    const full = join(d, name);
    if (statSync(full).isDirectory()) {
      walk(full);
      continue;
    }
    // Run reports in Markdown and source maps are not used by the site.
    if (name.endsWith('.map') || name.endsWith('.md')) continue;
    const path = relative(dist, full).split(sep).join('/');
    if (!/^[\x21-\x7e]+$/.test(path)) throw new Error(`path must be plain ASCII with no spaces: ${path}`);
    const type = TYPES[extname(name).slice(1).toLowerCase()];
    if (!type) throw new Error(`no content type for ${path}`);
    const bytes = readFileSync(full);
    if (bytes.length > MAX_FILE) throw new Error(`${path} is too big for SiteRegistry`);
    const chunks = Math.max(1, Math.ceil(bytes.length / CHUNK));
    const i = files.length;
    for (let c = 0; c < chunks; c++) writeFileSync(join(out, 'chunks', `${i}_${c}.bin`), bytes.subarray(c * CHUNK, (c + 1) * CHUNK));
    files.push({ path, type, sha: `0x${createHash('sha256').update(bytes).digest('hex')}`, size: bytes.length, chunks });
  }
};
walk(dist);
if (!files.some((f) => f.path === 'index.html')) throw new Error('dist has no index.html. Run npm run build first.');

writeFileSync(
  join(out, 'manifest.json'),
  JSON.stringify(
    {
      paths: files.map((f) => f.path),
      types: files.map((f) => f.type),
      shas: files.map((f) => f.sha),
      sizes: files.map((f) => f.size),
      chunks: files.map((f) => f.chunks),
    },
    null,
    1,
  ),
);
const bytes = files.reduce((s, f) => s + f.size, 0);
const pieces = files.reduce((s, f) => s + f.chunks, 0);
console.log(`${files.length} files, ${(bytes / 1024).toFixed(0)} KB, ${pieces} pieces of up to 24 KB.`);
for (const f of files) console.log(`  ${String(f.size).padStart(8)} B  ${f.chunks} piece(s)  ${f.path}`);

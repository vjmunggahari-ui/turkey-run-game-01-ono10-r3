// Turkey Run: The Great Gobble Escape — dossier builder (main.ts)
// Reads game/ + screenshots/ from the repo root, writes dossier.json plus
// copies of game/ and screenshots/ into the output directory.
// Output dir: $MAKEFUN_OUTPUT_DIR, or <repo>/output when unset. The repo is
// never written to when MAKEFUN_OUTPUT_DIR points elsewhere (grader mode).
import { readFileSync, writeFileSync, mkdirSync, cpSync, readdirSync, rmSync, existsSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DOSSIER_SCHEMA, DOSSIER_MAX_BYTES } from './vendor/makefun-game.ts';

const repoRoot = dirname(fileURLToPath(import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR || join(repoRoot, 'output');

// A previous run may have copied the repo's read-only modes into the output
// dir; a second run must still succeed, so clear any old copies first,
// making them writable before removal (removing files inside a read-only
// directory would fail with EACCES).
function makeWritable(dir: string): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) makeWritable(p);
    chmodSync(p, e.isDirectory() ? 0o755 : 0o644);
  }
  chmodSync(dir, 0o755);
}
function resetCopy(dest: string): void {
  if (!existsSync(dest)) return;
  makeWritable(dest);
  rmSync(dest, { recursive: true, force: true });
}

mkdirSync(outDir, { recursive: true });
resetCopy(join(outDir, 'game'));
resetCopy(join(outDir, 'screenshots'));
cpSync(join(repoRoot, 'game'), join(outDir, 'game'), { recursive: true });
cpSync(join(repoRoot, 'screenshots'), join(outDir, 'screenshots'), { recursive: true });

const caps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

const bytes = buildDossier(repoRoot, caps);
const dossierPath = join(outDir, 'dossier.json');
writeFileSync(dossierPath, bytes);

// Read-back self-check: the bytes on disk must equal the bytes built, the
// document must parse, and its schema must be the dossier schema.
const back = readFileSync(dossierPath);
if (!back.equals(Buffer.from(bytes))) {
  throw new Error('dossier read-back mismatch: bytes on disk differ from built bytes');
}
const doc = JSON.parse(new TextDecoder('utf-8').decode(back));
if (doc.schema !== DOSSIER_SCHEMA) {
  throw new Error('dossier schema mismatch: ' + String(doc.schema));
}
if (back.length > DOSSIER_MAX_BYTES) {
  throw new Error('dossier exceeds max bytes: ' + back.length);
}
// Extended read-back check: the copied game/ and screenshots/ in the output
// dir must match the repo byte-for-byte (index.html) and by name (shots),
// and the dossier cover must be the first screenshot by name.
const repoIndex = readFileSync(join(repoRoot, 'game', 'index.html'));
const outIndex = readFileSync(join(outDir, 'game', 'index.html'));
if (!outIndex.equals(repoIndex)) {
  throw new Error('copied game/index.html differs from repo game/index.html');
}
const repoShots = readdirSync(join(repoRoot, 'screenshots')).sort();
const outShots = readdirSync(join(outDir, 'screenshots')).sort();
if (repoShots.length !== 4 || outShots.join(',') !== repoShots.join(',')) {
  throw new Error('screenshot copy mismatch: repo [' + repoShots.join(',') + '] vs out [' + outShots.join(',') + ']');
}
if (doc.cover !== 0) {
  throw new Error('dossier cover is not the first screenshot: ' + String(doc.cover));
}
if (typeof doc.text !== 'string' || doc.text.length === 0) {
  throw new Error('dossier text is empty or missing');
}
console.log('dossier written: ' + dossierPath + ' (' + back.length + ' bytes, schema ' + doc.schema + ', images ' + (doc.images ? doc.images.length : 0) + ')');

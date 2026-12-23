#!/usr/bin/env node
// Release packaging (npm run release runs build, tests and the audit first).
//   release/turfmaker/          index.html, LICENSE, THIRD_PARTY_NOTICES.md, LEGAL.md, CREDITS.md, licences/<dep>.txt
//   release/turfmaker-<v>.zip   the same folder zipped
//   release/turfmaker-emu-mame0285-<v>.zip   (only when dist/emu exists) the MAME wasm
//        emulator files incl. MAME's COPYING.txt, legal/ and SOURCE-OFFER.txt, kept separate because they are GPL.
// Refuses to package anything that looks like a ROM, BIOS or zip archive (users bring their own
// turfmast.zip / neogeo.zip; we never ship them). release/ is gitignored.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import { checkShippable, walk } from './release-lib.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(repo, 'dist');
const out = join(repo, 'release');
const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
const version = pkg.version;
const MAME_TAG = 'mame0285';

const fail = msg => { console.error('release: ' + msg); process.exit(1); };

// ---- inputs
if (!existsSync(join(dist, 'index.html'))) fail('dist/index.html is missing: run npm run build first');
const licences = [
  ['fflate', join(repo, 'node_modules/fflate/LICENSE')],
  ['fast-xml-parser', join(repo, 'node_modules/fast-xml-parser/LICENSE')],
];
for (const [n, p] of licences) if (!existsSync(p)) fail('licence text of ' + n + ' not found at ' + relative(repo, p) + ' (npm install?)');
for (const f of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'docs/legal.md', 'docs/credits.md']) if (!existsSync(join(repo, f))) fail(f + ' is missing');

// everything under dist/ is checked, shipped or not
const problems = [];
for (const f of walk(dist)) { const why = checkShippable(f, readFileSync(f)); if (why) problems.push(relative(repo, f) + ': ' + why); }
if (problems.length) fail('refusing to package:\n  ' + problems.join('\n  '));

// ---- main release folder
if (existsSync(out)) {
  if (basename(out) !== 'release' || dirname(out) !== repo) fail('unexpected release folder ' + out);
  rmSync(out, { recursive: true, force: true });
}
const appDir = join(out, 'turfmaker');
mkdirSync(join(appDir, 'licences'), { recursive: true });
const app = new Map();
const put = (rel, bytes) => { const why = checkShippable(rel, bytes); if (why) fail('refusing to package ' + rel + ': ' + why); app.set(rel, bytes); writeFileSync(join(appDir, rel), bytes); };
put('index.html', readFileSync(join(dist, 'index.html')));
put('LICENSE', readFileSync(join(repo, 'LICENSE')));
put('THIRD_PARTY_NOTICES.md', readFileSync(join(repo, 'THIRD_PARTY_NOTICES.md')));
put('LEGAL.md', readFileSync(join(repo, 'docs/legal.md')));
put('CREDITS.md', readFileSync(join(repo, 'docs/credits.md')));
for (const [n, p] of licences) put('licences/' + n + '.txt', readFileSync(p));
put('README.txt', Buffer.from('Turf Maker ' + version + '\n\nOpen index.html in a browser. It runs fully offline in the page.\n'
  + 'You need your own MAME turfmast.zip; no game data is included or downloaded.\n'
  + 'Licences: LICENSE (this project), THIRD_PARTY_NOTICES.md and licences/ (bundled libraries). See also LEGAL.md and CREDITS.md.\n'
  + 'Source code and issues: https://github.com/kuzearcade/turfmaker\n'));
const zipName = 'turfmaker-' + version + '.zip';
writeFileSync(join(out, zipName), zipSync(Object.fromEntries([...app].map(([k, v]) => ['turfmaker/' + k, new Uint8Array(v)])), { level: 9 }));
const made = [relative(repo, appDir) + '/', 'release/' + zipName];

// ---- optional emulator zip (GPL, separate)
const emuDir = join(dist, 'emu');
if (existsSync(emuDir) && statSync(emuDir).isDirectory()) {
  // package-emu.mjs puts MAME's COPYING.txt, legal/*.txt (full licence texts) and SOURCE-OFFER.txt next to the engine
  for (const f of ['COPYING.txt', 'SOURCE-OFFER.txt', 'legal/GPL-2.0.txt']) if (!existsSync(join(emuDir, f))) fail('dist/emu/' + f + ' is missing: re-run npm run build:emu');
  const emu = {};
  for (const f of walk(emuDir)) emu['turfmaker-emu/' + relative(emuDir, f)] = new Uint8Array(readFileSync(f));
  for (const k of Object.keys(emu)) { const why = checkShippable(k, emu[k]); if (why) fail('refusing to package ' + k + ': ' + why); }
  const emuZip = 'turfmaker-emu-' + MAME_TAG + '-' + version + '.zip';
  writeFileSync(join(out, emuZip), zipSync(emu, { level: 9 }));
  made.push('release/' + emuZip);
} else console.log('release: no dist/emu (npm run build:emu); emulator zip skipped');

console.log('release: wrote\n  ' + made.join('\n  '));

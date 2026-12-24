#!/usr/bin/env node
// Package the in-browser emulator next to the editor build.
//   npm run build:emu        -> dist/emu/{player.html, ntmneo.js, ntmneo.wasm}
//   npm run build:emu:full   -> the above plus dist/index-full.html (editor + emulator in one file)
// Engine files are taken from (first found): $NTM_MAME_WASM_DIR, local/emu/build/mame (built by
// tools/emu/build-mame-wasm.sh). If none exist and --build is given, the build script is run.
// Build outputs are never committed (dist/ and local/ are gitignored).
// The emulator is MAME (GPL-2.0-or-later); see docs/emulator.md for the source offer.
import { existsSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, statSync, readdirSync, rmSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Set(process.argv.slice(2));
const dist = process.env.NTM_DIST_DIR ? resolve(process.env.NTM_DIST_DIR) : join(repo, 'dist'); // override for tests
const out = join(dist, 'emu');
const candidates = [process.env.NTM_MAME_WASM_DIR, join(repo, 'local/emu/build/mame')].filter(Boolean);
let src = candidates.find(d => existsSync(join(d, 'ntmneo.js')) && existsSync(join(d, 'ntmneo.wasm')));
if (!src && args.has('--build')) {
  const r = spawnSync('bash', [join(repo, 'tools/emu/build-mame-wasm.sh'), join(repo, 'local/emu/build')], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
  src = candidates.find(d => existsSync(join(d, 'ntmneo.js')) && existsSync(join(d, 'ntmneo.wasm')));
}
if (!src && args.has('--if-available')) { console.log('build:emu: no MAME wasm build found, skipping (emulator tests will be skipped)'); process.exit(0); }
if (!src) {
  console.error('No MAME wasm build found. Run tools/emu/build-mame-wasm.sh (needs emsdk 3.1.74, ~10 min),');
  console.error('or set NTM_MAME_WASM_DIR to a folder with ntmneo.js + ntmneo.wasm, or pass --build.');
  process.exit(1);
}
if (!existsSync(join(dist, 'index.html'))) { console.error('dist/index.html is missing: run npm run build first.'); process.exit(1); }
mkdirSync(out, { recursive: true });
copyFileSync(join(repo, 'src/emu/player.html'), join(out, 'player.html'));
copyFileSync(join(src, 'ntmneo.js'), join(out, 'ntmneo.js'));
copyFileSync(join(src, 'ntmneo.wasm'), join(out, 'ntmneo.wasm'));
// ---- MAME licence compliance (GPL-2.0-or-later): ship MAME's COPYING, the full licence texts from its
// docs/legal folder and a source offer next to the binary. Taken from the MAME source tree the engine was
// built from ($NTM_MAME_SRC_DIR if set, else the engine folder itself or local/emu/build/mame); refuses to package
// the engine without them.
const MAME_TAG = 'mame0285';
const srcTree = (process.env.NTM_MAME_SRC_DIR ? [process.env.NTM_MAME_SRC_DIR] : [src, join(repo, 'local/emu/build/mame')])
  .find(d => existsSync(join(d, 'COPYING')) && existsSync(join(d, 'docs/legal/GPL-2.0')));
if (!srcTree) {
  console.error('MAME licence texts not found (COPYING and docs/legal/GPL-2.0). Set NTM_MAME_SRC_DIR to the ' + MAME_TAG + ' source tree.');
  process.exit(1);
}
const legalOut = join(out, 'legal');
rmSync(legalOut, { recursive: true, force: true });
mkdirSync(legalOut, { recursive: true });
copyFileSync(join(srcTree, 'COPYING'), join(out, 'COPYING.txt'));
const legalFiles = readdirSync(join(srcTree, 'docs/legal')).filter(f => statSync(join(srcTree, 'docs/legal', f)).isFile()).sort();
for (const f of legalFiles) copyFileSync(join(srcTree, 'docs/legal', f), join(legalOut, f + '.txt'));
export const SOURCE_OFFER = 'Turf Maker test emulator: a custom build based on MAME (' + MAME_TAG + '), Neo Geo driver only, compiled to\n'
  + 'WebAssembly with Emscripten. It is not an official MAME release. MAME is a registered trademark of Gregory Ember.\n\n'
  + 'Licence: MAME as a whole is distributed under the GNU General Public License, version 2 or (at your option) any\n'
  + 'later version. Individual source files may carry less restrictive licences (mostly BSD-3-Clause), as noted in\n'
  + 'their headers. See COPYING.txt and the full licence texts in legal/ (GPL-2.0.txt and others).\n\n'
  + 'Corresponding source code, available to anyone at no charge:\n'
  + '  - MAME source, unmodified, git tag ' + MAME_TAG + ': https://github.com/mamedev/mame/tree/' + MAME_TAG + '\n'
  + '  - the build script with the exact configuration, flags and Emscripten version (3.1.74):\n'
  + '    tools/emu/build-mame-wasm.sh in the Turf Maker source repository, https://github.com/kuzearcade/turfmaker\n'
  + '  - player.html (the page that loads the engine) is Turf Maker code, included here in readable form.\n'
  + 'If you cannot obtain the source from these places, open an issue at https://github.com/kuzearcade/turfmaker/issues\n'
  + 'and a copy will be provided.\n\n'
  + 'The Turf Maker editor (index.html) is a separate program under the MIT License; it starts this emulator only\n'
  + 'on request and talks to it by messages. These files contain no game or BIOS data.\n';
writeFileSync(join(out, 'SOURCE-OFFER.txt'), SOURCE_OFFER);
writeFileSync(join(out, 'README.txt'), 'Emulator files for Turf Maker: a custom build based on MAME ' + MAME_TAG + ' (Neo Geo driver only), compiled to WebAssembly.\n'
  + 'MAME is free software under the GNU GPL v2 or later: see COPYING.txt, legal/ and SOURCE-OFFER.txt.\n'
  + 'Source: https://github.com/mamedev/mame/tree/' + MAME_TAG + ' and tools/emu/build-mame-wasm.sh in https://github.com/kuzearcade/turfmaker\n'
  + 'These files contain no game or BIOS data. Keep this folder (named emu) next to index.html.\n');
const mb = n => (n / 1048576).toFixed(1) + ' MiB';
console.log('dist/emu: licence files (COPYING.txt, SOURCE-OFFER.txt, legal/' + legalFiles.length + ' texts), player.html, ntmneo.js (' + mb(statSync(join(out, 'ntmneo.js')).size) + '), ntmneo.wasm (' + mb(statSync(join(out, 'ntmneo.wasm')).size) + ') from ' + src);

if (args.has('--full')) {
  const html = readFileSync(join(dist, 'index.html'), 'utf8');
  // MIT requires the licence text to travel with the code: Turf Maker's own LICENSE plus each library bundled in
  // dist/index.html (same list as tools/release.mjs). Refuse to build the one-file page without them.
  const mitSources = [['Turf Maker', join(repo, 'LICENSE')],
    ['fflate', join(repo, 'node_modules/fflate/LICENSE')],
    ['fast-xml-parser', join(repo, 'node_modules/fast-xml-parser/LICENSE')]];
  const missing = mitSources.filter(([, p]) => !existsSync(p));
  if (missing.length) { console.error('licence text not found: ' + missing.map(([n, p]) => n + ' (' + p + ')').join(', ') + ' (npm install?)'); process.exit(1); }
  const MIT_LICENCES = mitSources.map(([n, p]) => '==== ' + n + ' ====\n\n' + readFileSync(p, 'utf8').trim() + '\n').join('\n');
  const b64 = buf => Buffer.from(buf).toString('base64').replace(/.{1,4096}/g, '$&\n');
  const wasmGz = gzipSync(readFileSync(join(src, 'ntmneo.wasm')), { level: 9 });
  const blocks = ['<script type="application/octet-stream" id="ntm-emu-player">' + b64(readFileSync(join(repo, 'src/emu/player.html'))) + '</script>',
    '<script type="application/octet-stream" id="ntm-emu-js">' + b64(readFileSync(join(src, 'ntmneo.js'))) + '</script>',
    '<script type="application/octet-stream" id="ntm-emu-wasm">' + b64(wasmGz) + '</script>',
    // MAME licence texts travel inside the one-file build too (shown by Help > Legal)
    '<script type="application/octet-stream" id="ntm-emu-licence">' + b64(Buffer.from(SOURCE_OFFER + '\n\n==== COPYING ====\n\n' + readFileSync(join(srcTree, 'COPYING'), 'utf8') + '\n\n==== GPL-2.0 ====\n\n' + readFileSync(join(srcTree, 'docs/legal/GPL-2.0'), 'utf8') + '\n\n==== BSD-3-Clause ====\n\n' + readFileSync(join(srcTree, 'docs/legal/BSD-3-Clause'), 'utf8'))) + '</script>',
    // MIT licence texts of Turf Maker and the libraries bundled in the editor, so the one file is complete on its own
    '<script type="application/octet-stream" id="ntm-licences">' + b64(Buffer.from(MIT_LICENCES)) + '</script>'].join('\n');
  // the blob: player inherits this page's CSP, so WebAssembly compilation must be allowed here too
  let full = html.replace(/script-src 'self' 'unsafe-inline' blob:/, "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:");
  if (full === html) { console.error('could not find the CSP script-src in dist/index.html'); process.exit(1); }
  full = full.replace(/<\/body>/i, () => blocks + '\n</body>');
  writeFileSync(join(dist, 'index-full.html'), full);
  console.log('dist/index-full.html: ' + mb(statSync(join(dist, 'index-full.html')).size) + ' (editor + emulator; works offline from file://)');
}

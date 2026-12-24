#!/usr/bin/env node
// Assemble the Cloudflare Worker static-assets folder (dist/site/) from the one-file build.
//   npm run build:cf   -> dist/site/index.html (= dist/index-full.html) plus licence files and _headers
// The Worker (wrangler.jsonc) serves dist/site/ as static assets; there is no Worker script.
// dist/ is gitignored, so nothing here is ever committed, and npm run audit scans dist/site/ like the rest of dist/.
import { existsSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, statSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dist = process.env.NTM_DIST_DIR ? resolve(process.env.NTM_DIST_DIR) : join(repo, 'dist'); // override for tests
const site = join(dist, 'site');
const fail = msg => { console.error('build:cf: ' + msg); process.exit(1); };

// Cloudflare refuses any single static asset over 25 MiB.
const MAX_ASSET = 25 * 1024 * 1024;

const full = join(dist, 'index-full.html');
if (!existsSync(full)) fail('dist/index-full.html is missing: run npm run build && npm run build:emu:full first.');
const html = readFileSync(full, 'utf8');
// Only the complete one-file build may be published: emulator, MAME licence and MIT licence blocks all present.
for (const id of ['ntm-emu-wasm', 'ntm-emu-js', 'ntm-emu-player', 'ntm-emu-licence', 'ntm-licences'])
  if (!html.includes('id="' + id + '"')) fail('dist/index-full.html has no ' + id + ' block: rebuild it with npm run build:emu:full.');
if (statSync(full).size > MAX_ASSET) fail('dist/index-full.html is over the 25 MiB Cloudflare static asset limit.');

const emu = join(dist, 'emu');
for (const f of ['COPYING.txt', 'SOURCE-OFFER.txt', 'legal/GPL-2.0.txt'])
  if (!existsSync(join(emu, f))) fail('dist/emu/' + f + ' is missing: run npm run build:emu:full first.');

rmSync(site, { recursive: true, force: true });
mkdirSync(join(site, 'licences/mame/legal'), { recursive: true });
mkdirSync(join(site, 'source'), { recursive: true });

copyFileSync(full, join(site, 'index.html'));
// Licence texts and the GPL source offer as plain files too, so they can be linked and fetched directly.
copyFileSync(join(repo, 'LICENSE'), join(site, 'licences/LICENSE.txt'));
copyFileSync(join(repo, 'THIRD_PARTY_NOTICES.md'), join(site, 'licences/THIRD_PARTY_NOTICES.txt'));
for (const [n, p] of [['fflate', 'node_modules/fflate/LICENSE'], ['fast-xml-parser', 'node_modules/fast-xml-parser/LICENSE']]) {
  if (!existsSync(join(repo, p))) fail('licence text of ' + n + ' not found at ' + p + ' (npm install?)');
  copyFileSync(join(repo, p), join(site, 'licences/' + n + '.txt'));
}
copyFileSync(join(emu, 'COPYING.txt'), join(site, 'licences/mame/COPYING.txt'));
copyFileSync(join(emu, 'SOURCE-OFFER.txt'), join(site, 'licences/mame/SOURCE-OFFER.txt'));
for (const f of readdirSync(join(emu, 'legal'))) copyFileSync(join(emu, 'legal', f), join(site, 'licences/mame/legal', f));
// The build script is part of the emulator's corresponding source (with the unmodified mame0285 tag).
copyFileSync(join(repo, 'tools/emu/build-mame-wasm.sh'), join(site, 'source/build-mame-wasm.sh'));

// Cloudflare static-assets headers file (applied by Cloudflare, not served). The page carries its own CSP in a
// meta tag; these add the headers a meta tag cannot set.
writeFileSync(join(site, '_headers'), [
  '/*',
  '  X-Content-Type-Options: nosniff',
  '  Referrer-Policy: no-referrer',
  '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  '/',
  '  Cache-Control: no-cache',
  '/index.html',
  '  Cache-Control: no-cache',
  '/source/*',
  '  Content-Type: text/plain; charset=utf-8',
  '',
].join('\n'));

const files = [];
const walk = d => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
walk(site);
const big = files.filter(p => statSync(p).size > MAX_ASSET);
if (big.length) fail('over the 25 MiB asset limit: ' + big.join(', '));
console.log('dist/site: ' + files.length + ' files, index.html ' + (statSync(join(site, 'index.html')).size / 1048576).toFixed(1) + ' MiB (ready for wrangler deploy)');

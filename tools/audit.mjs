#!/usr/bin/env node
// ROM-leak audit. Fails if any committed-or-committable file (git ls-files -co --exclude-standard)
// or any file in dist/ contains ROM data, has a ROM-like extension, or is a large binary blob.
// When mame_roms/turfmast.zip exists, every 8-byte-aligned 16-byte window of each ROM file (plus
// the CPU-order P1) is indexed; every offset of every scanned file is checked, which catches any
// copied run of 23+ bytes. Long hex and base64 runs in text files are decoded and checked too.
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, extname, relative } from 'node:path';
import { unzipSync } from 'fflate';
import { RomIndex } from './audit-lib.mjs';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const ROM = process.env.NTM_ROM ?? join(root, 'mame_roms/turfmast.zip');
const t0 = Date.now();
const problems = [];
const warnings = [];

// ---- file list
let files = [];
let tracked = new Set();
try {
  files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root }).toString().split('\0').filter(Boolean);
} catch { problems.push('git ls-files failed (is this a git repo?)'); }
function walk(dir) {
  if (!existsSync(dir)) return;
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p); else files.push(relative(root, p));
  }
}
tracked = new Set(files);
walk(join(root, 'dist'));
files = [...new Set(files)].filter((f) => existsSync(join(root, f)) && statSync(join(root, f)).isFile());

const ROM_EXT = new Set(['.zip', '.7z', '.rar', '.p1', '.p2', '.c1', '.c2', '.s1', '.m1', '.v1', '.v2', '.v3', '.v4', '.bin', '.rom', '.chd', '.neo', '.sp1', '.sfix', '.sm1', '.000', '.001']);
const BIN_LIMIT = 64 * 1024;
// Our own MAME WebAssembly build (npm run build:emu): allowed as large binaries but still scanned for
// ROM byte runs below. Only under dist/emu/, which is gitignored and never committed.
const EMU_BUILD_OUTPUTS = new Set(['dist/emu/ntmneo.wasm', 'dist/emu/ntmneo.js']);

// ---- ROM index (tools/audit-lib.mjs: generic windows such as counting sequences and alphabets are skipped)
const index = new RomIndex();
if (existsSync(ROM)) {
  const z = unzipSync(new Uint8Array(readFileSync(ROM)));
  for (const [name, data] of Object.entries(z)) {
    index.add(name, data);
    if (/p1\.p1$/i.test(name)) {
      const s = data.slice();
      for (let i = 0; i + 1 < s.length; i += 2) { const t = s[i]; s[i] = s[i + 1]; s[i + 1] = t; }
      index.add(name + ' (CPU word order)', s);
    }
  }
} else warnings.push('no ROM at ' + ROM + ': content scan skipped (extension/binary checks still run)');
const indexed = index.indexed;
const findMatch = buf => index.findMatch(buf);

function decodeRuns(text) {
  const out = [];
  for (const m of text.matchAll(/[0-9a-fA-F]{64,}/g)) {
    for (const shift of [0, 1]) {
      const h = m[0].slice(shift);
      const b = new Uint8Array(h.length >> 1);
      for (let i = 0; i < b.length; i++) b[i] = parseInt(h.substr(i * 2, 2), 16);
      out.push(['hex', b]);
    }
  }
  // the match may start with identifier characters glued to the payload: try every start shift
  for (const m of text.matchAll(/[A-Za-z0-9+/]{88,}={0,2}/g)) {
    for (let shift = 0; shift < 4; shift++) {
      const s = m[0].slice(shift).replace(/=+$/, '');
      out.push(['base64', Uint8Array.from(Buffer.from(s.slice(0, s.length - (s.length % 4)), 'base64'))]);
    }
  }
  return out;
}

let scannedBytes = 0;
for (const f of files) {
  const p = join(root, f);
  const ext = extname(f).toLowerCase();
  if (ROM_EXT.has(ext)) problems.push(f + ': ROM-like/archive extension ' + ext);
  const buf = new Uint8Array(readFileSync(p));
  scannedBytes += buf.length;
  const head = buf.subarray(0, 8192);
  const binary = head.includes(0);
  const emuBuild = EMU_BUILD_OUTPUTS.has(f) && !tracked.has(f);
  if (EMU_BUILD_OUTPUTS.has(f) && tracked.has(f)) problems.push(f + ': emulator build output must not be committed (dist/ is gitignored)');
  if (binary && buf.length > BIN_LIMIT && !emuBuild) problems.push(f + ': large binary blob (' + buf.length + ' bytes)');
  else if (emuBuild) warnings.push(f + ': emulator build output (' + buf.length + ' bytes), allowed as binary; scanned for ROM data');
  else if (binary) warnings.push(f + ': small binary file (' + buf.length + ' bytes)');
  const m = findMatch(buf);
  if (m) { problems.push(f + ': contains ROM data at offset ' + m.offset + ' (matches ' + m.rom + ' @0x' + m.romOffset.toString(16) + ')'); continue; }
  if (!binary && indexed) {
    const text = new TextDecoder().decode(buf);
    for (const [kind, b] of decodeRuns(text)) {
      const mm = findMatch(b);
      if (mm) { problems.push(f + ': ' + kind + '-encoded ROM data (matches ' + mm.rom + ' @0x' + mm.romOffset.toString(16) + ')'); break; }
    }
  }
}

const secs = ((Date.now() - t0) / 1000).toFixed(1);
for (const w of warnings) console.log('warn: ' + w);
console.log('audit: ' + files.length + ' files, ' + (scannedBytes / 1024).toFixed(0) + ' KiB scanned, ' + indexed + ' ROM windows indexed, ' + secs + ' s');
if (problems.length) {
  for (const p of problems) console.error('FAIL: ' + p);
  console.error('audit failed: ' + problems.length + ' problem(s)');
  process.exit(1);
}
console.log('audit passed');

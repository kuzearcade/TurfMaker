import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { APP_NAME, APP_VERSION, CREDITS, LEGAL_PARAGRAPHS, SOURCE_URL, ISSUES_URL, MAME_SOURCE_URL, embeddedEmulatorLicence, embeddedLibraryLicences } from '../src/ui/about';
import { GPL_NOTICE } from '../src/emu/panel';
import pkg from '../package.json';

describe('about / credits / legal content', () => {
  it('names the product Turf Maker and links the repository', () => {
    expect(APP_NAME).toBe('Turf Maker');
    expect(APP_VERSION).toBe(pkg.version);
    expect(pkg.name).toBe('turfmaker');
    expect(SOURCE_URL).toBe('https://github.com/kuzearcade/turfmaker');
    expect(ISSUES_URL).toBe('https://github.com/kuzearcade/turfmaker/issues');
    expect(MAME_SOURCE_URL).toBe('https://github.com/mamedev/mame/tree/mame0285');
  });
  it('credits MAME with its licence and does not call the build official', () => {
    const mame = CREDITS.find(c => c.name === 'MAME')!;
    expect(mame.licence).toMatch(/GPL-2\.0-or-later/);
    expect(mame.who).toMatch(/MAME team/);
    expect(mame.url).toBe('https://www.mamedev.org/');
    expect(mame.role).toMatch(/based on MAME/);
    expect(mame.role).toMatch(/not an official MAME release/);
    expect(CREDITS.some(c => /Bryan McPhail/.test(c.who))).toBe(true);
    for (const n of ['fflate', 'fast-xml-parser', 'Emscripten', 'ntm-decomp']) expect(CREDITS.some(c => c.name === n)).toBe(true);
    const all = JSON.stringify(CREDITS) + LEGAL_PARAGRAPHS.join(' ') + GPL_NOTICE;
    expect(all).not.toMatch(/official MAME(?! release)/i);
  });
  it('legal text covers affiliation, no game data, local use and both licences', () => {
    const t = LEGAL_PARAGRAPHS.join(' ');
    expect(t).toMatch(/not affiliated with/);
    expect(t).toMatch(/SNK/); expect(t).toMatch(/Nazca/);
    expect(t).toMatch(/no game program code/);
    expect(t).toMatch(/never uploaded/);
    expect(t).toMatch(/MIT License/);
    expect(t).toMatch(/GNU General Public License version 2 or later/);
    expect(GPL_NOTICE).toMatch(/custom build based on MAME/);
  });
  it('decodes the licence block embedded in index-full.html', () => {
    const text = 'GNU GENERAL PUBLIC LICENSE é';
    const b64 = Buffer.from(text, 'utf8').toString('base64').replace(/.{1,8}/g, '$&\n');
    const doc = { getElementById: (id: string) => id === 'ntm-emu-licence' ? { textContent: b64 } : null } as unknown as Document;
    expect(embeddedEmulatorLicence(doc)).toBe(text);
    expect(embeddedEmulatorLicence({ getElementById: () => null } as unknown as Document)).toBeUndefined();
    const libDoc = { getElementById: (id: string) => id === 'ntm-licences' ? { textContent: b64 } : null } as unknown as Document;
    expect(embeddedLibraryLicences(libDoc)).toBe(text);
    expect(embeddedEmulatorLicence(libDoc)).toBeUndefined();
  });
});

describe('package-emu ships the MAME licence files (synthetic engine and source tree)', () => {
  const repo = resolve(__dirname, '..');
  const node = process.execPath;
  function setup(withLegal: boolean) {
    const root = mkdtempSync(join(tmpdir(), 'tm-emu-'));
    const engine = join(root, 'engine'); const srcTree = join(root, 'src'); const dist = join(root, 'dist');
    mkdirSync(engine); mkdirSync(join(srcTree, 'docs/legal'), { recursive: true }); mkdirSync(dist);
    writeFileSync(join(engine, 'ntmneo.js'), '// fake engine\n'); writeFileSync(join(engine, 'ntmneo.wasm'), Buffer.from([0, 97, 115, 109]));
    writeFileSync(join(srcTree, 'COPYING'), 'synthetic COPYING text\n');
    if (withLegal) { writeFileSync(join(srcTree, 'docs/legal/GPL-2.0'), 'synthetic GPL text\n'); writeFileSync(join(srcTree, 'docs/legal/BSD-3-Clause'), 'synthetic BSD text\n'); }
    writeFileSync(join(dist, 'index.html'), '<html><head><meta http-equiv="Content-Security-Policy" content="script-src \'self\' \'unsafe-inline\' blob:"></head><body></body></html>');
    const env = { ...process.env, NTM_MAME_WASM_DIR: engine, NTM_MAME_SRC_DIR: srcTree, NTM_DIST_DIR: dist };
    return { root, dist, env };
  }
  it('copies COPYING, legal/ texts and a source offer, and embeds them in index-full.html', () => {
    const { root, dist, env } = setup(true);
    try {
      const r = spawnSync(node, [join(repo, 'tools/emu/package-emu.mjs'), '--full'], { env, encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      const emu = join(dist, 'emu');
      expect(readFileSync(join(emu, 'COPYING.txt'), 'utf8')).toBe('synthetic COPYING text\n');
      expect(readFileSync(join(emu, 'legal/GPL-2.0.txt'), 'utf8')).toBe('synthetic GPL text\n');
      expect(existsSync(join(emu, 'legal/BSD-3-Clause.txt'))).toBe(true);
      const offer = readFileSync(join(emu, 'SOURCE-OFFER.txt'), 'utf8');
      expect(offer).toMatch(/https:\/\/github\.com\/mamedev\/mame\/tree\/mame0285/);
      expect(offer).toMatch(/tools\/emu\/build-mame-wasm\.sh/);
      expect(offer).toMatch(/https:\/\/github\.com\/kuzearcade\/turfmaker/);
      expect(offer).toMatch(/not an official MAME release/);
      const full = readFileSync(join(dist, 'index-full.html'), 'utf8');
      const m = full.match(/<script type="application\/octet-stream" id="ntm-emu-licence">([^<]*)<\/script>/);
      expect(m).toBeTruthy();
      const text = Buffer.from(m![1]!.replace(/\s+/g, ''), 'base64').toString('utf8');
      expect(text).toMatch(/synthetic GPL text/); expect(text).toMatch(/synthetic COPYING text/); expect(text).toMatch(/Corresponding source/);
      const lm = full.match(/<script type="application\/octet-stream" id="ntm-licences">([^<]*)<\/script>/);
      expect(lm).toBeTruthy();
      const libs = Buffer.from(lm![1]!.replace(/\s+/g, ''), 'base64').toString('utf8');
      for (const n of ['Turf Maker', 'fflate', 'fast-xml-parser']) expect(libs).toContain('==== ' + n + ' ====');
      expect(libs.match(/Permission is hereby granted/g)?.length).toBe(3);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  it('refuses to package the engine without the licence texts', () => {
    const { root, env } = setup(false);
    try {
      const r = spawnSync(node, [join(repo, 'tools/emu/package-emu.mjs')], { env, encoding: 'utf8' });
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/licence texts not found/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

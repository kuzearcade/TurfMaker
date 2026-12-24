import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// tools/cf/build-site.mjs with a synthetic dist/ (no engine, no ROM).
describe('build:cf assembles the Cloudflare static-assets folder', () => {
  const repo = resolve(__dirname, '..');
  const ids = ['ntm-emu-player', 'ntm-emu-js', 'ntm-emu-wasm', 'ntm-emu-licence', 'ntm-licences'];
  function setup(blocks: string[]) {
    const root = mkdtempSync(join(tmpdir(), 'tm-cf-'));
    const dist = join(root, 'dist');
    mkdirSync(join(dist, 'emu/legal'), { recursive: true });
    writeFileSync(join(dist, 'index-full.html'), '<html><body>synthetic page' + blocks.map(id => '<script type="application/octet-stream" id="' + id + '">AA==</script>').join('') + '</body></html>');
    writeFileSync(join(dist, 'emu/COPYING.txt'), 'synthetic COPYING\n');
    writeFileSync(join(dist, 'emu/SOURCE-OFFER.txt'), 'synthetic offer\n');
    writeFileSync(join(dist, 'emu/legal/GPL-2.0.txt'), 'synthetic GPL\n');
    const run = () => spawnSync(process.execPath, [join(repo, 'tools/cf/build-site.mjs')], { env: { ...process.env, NTM_DIST_DIR: dist }, encoding: 'utf8' });
    return { root, dist, run };
  }
  it('publishes index-full.html as index.html with licences, the build script and _headers', () => {
    const { root, dist, run } = setup(ids);
    try {
      const r = run();
      expect(r.status, r.stderr).toBe(0);
      const site = join(dist, 'site');
      expect(readFileSync(join(site, 'index.html'), 'utf8')).toContain('synthetic page');
      expect(readFileSync(join(site, 'licences/mame/SOURCE-OFFER.txt'), 'utf8')).toBe('synthetic offer\n');
      expect(readFileSync(join(site, 'licences/mame/legal/GPL-2.0.txt'), 'utf8')).toBe('synthetic GPL\n');
      for (const f of ['LICENSE.txt', 'THIRD_PARTY_NOTICES.txt', 'fflate.txt', 'fast-xml-parser.txt']) expect(existsSync(join(site, 'licences', f))).toBe(true);
      expect(readFileSync(join(site, 'source/build-mame-wasm.sh'), 'utf8')).toMatch(/mame0285/);
      const headers = readFileSync(join(site, '_headers'), 'utf8');
      expect(headers).toMatch(/X-Content-Type-Options: nosniff/);
      expect(headers).toMatch(/\/source\/\*\n  Content-Type: text\/plain/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  it('refuses a page without the emulator or licence blocks', () => {
    for (const missing of ['ntm-emu-wasm', 'ntm-licences']) {
      const { root, dist, run } = setup(ids.filter(id => id !== missing));
      try {
        const r = run();
        expect(r.status).not.toBe(0);
        expect(r.stderr).toContain(missing);
        expect(existsSync(join(dist, 'site'))).toBe(false);
      } finally { rmSync(root, { recursive: true, force: true }); }
    }
  });
  it('wrangler.jsonc serves dist/site as static assets', () => {
    const cfg = readFileSync(join(repo, 'wrangler.jsonc'), 'utf8');
    expect(cfg).toMatch(/"directory": "\.\/dist\/site"/);
    expect(cfg).not.toMatch(/"main"/);
  });
});

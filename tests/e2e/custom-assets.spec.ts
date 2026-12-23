/**
 * Custom assets in the real editor (A24): make a custom object and a terrain texture in the asset
 * editor, place / paint them, save the course XML with the assets embedded, reopen it in a fresh
 * profile (assets restored into the library), export and check that the sprite ROMs got the new
 * tiles. With NTM_E2E_MAME=1 the export is booted in MAME (headless, muted) to hole 1.
 * Needs the user's ROM (NTM_ROM). Screenshots go to local/a24/<browser>.
 * All pictures here are generated procedurally by the test (no game data).
 */
import { test, expect, type Page } from '@playwright/test';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { unzipSync } from 'fflate';
import { openEditor, haveRom, ROM } from './helpers';
import { encodePng } from '../../src/core/customassets/png-encode';
import { createImage } from '../../src/core/gfx/image';
import { courseFromXml } from '../../src/core/xml/course-xml';
import { RomSet } from '../../src/core/rom/romset';
import { buildExport, toAssignments } from '../../src/ui/export-build';
import { isCustomTerrainWord } from '../../src/core/customassets/terrain';

test.skip(!haveRom, 'no ROM');

/** Original procedural art: a striped beacon on a post (object). */
function beaconPng(): Buffer {
  const w = 24, h = 40, img = createImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    const head = y < 22 && (x - 12) ** 2 + (y - 11) ** 2 < 110;
    const post = y >= 20 && x >= 10 && x < 14;
    if (!head && !post) continue;
    const c = head ? ((y >> 2) % 2 ? [250, 120, 20] : [250, 250, 250]) : [90, 70, 60];
    img.data[o] = c[0]!; img.data[o + 1] = c[1]!; img.data[o + 2] = c[2]!; img.data[o + 3] = 255;
  }
  return Buffer.from(encodePng(img));
}
/** Original procedural 32x32 texture: diagonal mown stripes with light dots (terrain). */
function stripesPng(): Buffer {
  const w = 32, h = 32, img = createImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    const band = Math.floor(((x + y) % 32) / 8) % 2;
    const dot = (x % 8 === 3 && y % 8 === 5);
    const c = dot ? [230, 230, 120] : band ? [40, 150, 60] : [90, 200, 90];
    img.data[o] = c[0]!; img.data[o + 1] = c[1]!; img.data[o + 2] = c[2]!; img.data[o + 3] = 255;
  }
  return Buffer.from(encodePng(img));
}

async function waitAutotile(page: Page) {
  await expect.poll(() => page.evaluate('window.__ntm.autotileReady'), { timeout: 60_000 }).toBe(true);
  await page.waitForTimeout(300);
}
async function fileMenu(page: Page, item: string) {
  await page.getByLabel('File menu').click();
  await page.getByRole('menuitem', { name: item }).click();
}
async function makeAsset(page: Page, item: string, name: string, png: Buffer, setup: (dlg: ReturnType<Page['locator']>) => Promise<void>) {
  await fileMenu(page, item);
  const dlg = page.locator('dialog[aria-label="Asset editor"]');
  await expect(dlg).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await dlg.getByRole('button', { name: 'Import picture…' }).click();
  const stem = name.toLowerCase().replace(/ /g, '-');
  await (await chooser).setFiles({ name: stem + '.png', mimeType: 'image/png', buffer: png });
  await expect(dlg.getByLabel('Name')).toHaveValue(stem); // the picture's file name fills in first
  await dlg.getByLabel('Name').fill(name);
  await dlg.getByLabel('Author').fill('e2e');
  await setup(dlg);
  return dlg;
}

test('custom object + terrain texture: paint, save with embedded assets, reopen fresh, export', async ({ browser, browserName }) => {
  test.setTimeout(420_000);
  const SHOTS = 'local/a24/' + browserName;
  mkdirSync(SHOTS, { recursive: true });
  const shot = (p: Page, n: string) => p.screenshot({ path: SHOTS + '/' + n + '.png' });

  // ---------------------------------------------------------------- profile A: create + paint + save
  const ctxA = await browser.newContext({ acceptDownloads: true, viewport: { width: 1600, height: 1000 } });
  const page = await ctxA.newPage();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await openEditor(page);
  await waitAutotile(page);
  await page.evaluate("(() => { const s = window.__ntm; s.course.meta.name = 'Custom Assets'; s.course.meta.shortName = 'CUSTOM'; s.course.meta.label = 'MY ASSETS'; })()");

  // custom object
  let dlg = await makeAsset(page, 'New custom object…', 'Beacon', beaconPng(), async d => { await d.getByLabel('Behaviour').selectOption('obstacle-4'); });
  await shot(page, '01-object-editor');
  await dlg.getByRole('button', { name: 'Save asset' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.locator('button.swatch', { hasText: 'Beacon' })).toBeVisible();

  // where to put things: between tee and pin of hole 1
  const geo = await page.evaluate("(() => { const h = window.__ntm.course.holes[0]; return { w: h.width, h: h.height, tee: h.tee, pin: h.pins[0] }; })()") as { w: number; h: number; tee: { x: number; y: number }; pin: { x: number; y: number } };
  const tc = { x: Math.floor(geo.tee.x / 16), y: Math.floor(geo.tee.y / 16) }, pc = { x: Math.floor(geo.pin.x / 16), y: Math.floor(geo.pin.y / 16) };
  const at = (f: number) => ({ x: Math.round(tc.x + (pc.x - tc.x) * f), y: Math.round(tc.y + (pc.y - tc.y) * f) });
  const client = (x: number, y: number) => page.evaluate('window.__ntm.cellToClient(' + x + ',' + y + ')') as Promise<{ x: number; y: number }>;

  // texture brush (fairway surface) painted as a band from the tee towards the pin
  dlg = await makeAsset(page, 'New terrain texture…', 'Mown stripes', stripesPng(), async d => { await d.getByLabel('Plays like').selectOption('0'); });
  // A26: a 32x32 picture is a repeating pattern (4 game tiles), not a piece sheet
  await expect(dlg.getByLabel('Texture layout')).toHaveValue('pattern');
  await expect(dlg.locator('.budget')).toContainText('2x2 repeating pattern');
  await shot(page, '02-texture-editor');
  await dlg.getByRole('button', { name: 'Save asset' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.locator('button.swatch', { hasText: 'Mown stripes' })).toBeVisible();
  await page.locator('button.swatch', { hasText: 'Mown stripes' }).click();
  await page.keyboard.press('r');
  const a = at(0.12), b = at(0.7);
  const x0 = Math.max(1, Math.min(a.x, b.x) - 6), x1 = Math.min(geo.w - 2, Math.max(a.x, b.x) + 6);
  const y0 = Math.max(1, Math.min(a.y, b.y)), y1 = Math.min(geo.h - 2, Math.max(a.y, b.y));
  const p0 = await client(x0, y0), p1 = await client(x1, y1);
  await page.mouse.move(p0.x + 2, p0.y + 2); await page.mouse.down();
  await page.mouse.move((p0.x + p1.x) / 2, (p0.y + p1.y) / 2, { steps: 4 });
  await page.mouse.move(p1.x + 2, p1.y + 2, { steps: 4 }); await page.mouse.up();
  await page.waitForTimeout(300);
  const painted = await page.evaluate("(() => { const h = window.__ntm.course.holes[0]; let n = 0; for (const w of h.terrain) if ((w & 0xc000) === 0x8000) n++; return { n, extra: h.extra }; })()") as { n: number; extra: Record<string, string> };
  expect(painted.n, 'texture cells painted').toBeGreaterThan(50);
  expect(Object.values(painted.extra)).toContain('user:mown-stripes');
  // A26: the pattern's 4 variants are laid out across the band; undo removes the cells and the texture slot together
  const variants = await page.evaluate("(() => { const s = new Set(); for (const w of window.__ntm.course.holes[0].terrain) if ((w & 0xc000) === 0x8000) s.add(w & 0x3f); return s.size; })()") as number;
  expect(variants, 'pattern variants used').toBe(4);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  const undone = await page.evaluate("(() => { const h = window.__ntm.course.holes[0]; return { n: h.terrain.filter(w => (w & 0xc000) === 0x8000).length, refs: Object.values(h.extra ?? {}) }; })()") as { n: number; refs: string[] };
  expect(undone.n).toBe(0);
  expect(undone.refs).not.toContain('user:mown-stripes');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  expect(await page.evaluate("Object.values(window.__ntm.course.holes[0].extra ?? {})")).toContain('user:mown-stripes');

  // place the object beside the band
  await page.locator('button.swatch', { hasText: 'Beacon' }).click();
  await page.keyboard.press('o');
  const op = at(0.45), oc = await client(Math.min(geo.w - 2, op.x + 7), op.y);
  await page.mouse.click(oc.x + 4, oc.y + 4);
  const objs = await page.evaluate("window.__ntm.course.holes[0].objects.map(o => o.asset)") as string[];
  expect(objs).toContain('user:beacon');
  // look at it (overhead editor view shows the texture and the object picture)
  const mid = await client(Math.round((x0 + x1) / 2), Math.round((y0 + y1) / 2));
  for (let i = 0; i < 2; i++) { await page.mouse.move(mid.x, mid.y); await page.mouse.wheel(0, -300); await page.waitForTimeout(80); }
  await page.keyboard.press('v');
  await page.waitForTimeout(200);
  await shot(page, '03-painted-and-placed');

  // A27: no false problems from the texture cells or the custom object in the checks panel, and
  // the playtest's game view runs on the export-patched image, so the beacon shows as in the game
  const A27 = 'local/a27/' + browserName;
  mkdirSync(A27, { recursive: true });
  await page.waitForTimeout(800);
  const checks = await page.locator('[aria-label="Course checks"]').innerText();
  expect(checks, 'checks panel').not.toMatch(/custom|texture|cannot be exported|placeholder/i);
  expect(checks, 'checks panel: no errors').not.toContain('✘');
  expect(checks, 'checks panel: no errors').not.toMatch(/\d+ problems?/);
  await page.screenshot({ path: A27 + '/01-checks-panel.png' });
  await page.getByRole('tab', { name: /Playtest/ }).click();
  const pv = page.locator('.ntm-pv');
  await expect(pv).toBeVisible();
  await expect(pv).toHaveAttribute('data-image', 'export', { timeout: 30_000 });
  await expect(pv.locator('[data-k="view"]')).toHaveText('game (exact)');
  await page.waitForTimeout(500);
  const orange = await page.evaluate("(() => { const c = document.querySelectorAll('.ntm-pv canvas')[1]; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 220 && d[i + 1] > 70 && d[i + 1] < 180 && d[i + 2] < 70) n++; return n; })()") as number;
  await pv.locator('canvas').nth(1).screenshot({ path: A27 + '/02-playtest-game-view.png' });
  await page.screenshot({ path: A27 + '/03-playtest.png' });
  expect(orange, 'beacon pixels in the game view').toBeGreaterThan(3);
  await page.getByRole('tab', { name: 'Edit' }).click();

  // save with embedded assets (default on)
  await page.getByLabel('File menu').click();
  await expect(page.getByTestId('embed-assets')).toBeChecked();
  await page.getByLabel('File menu').click();
  const dl = page.waitForEvent('download');
  await fileMenu(page, 'Save course XML');
  const xmlPath = SHOTS + '/custom-assets.ntmcourse.xml';
  writeFileSync(xmlPath, readFileSync(await (await dl).path()));
  const xml = readFileSync(xmlPath, 'utf8');
  const saved = courseFromXml(xml);
  expect(saved.embeddedAssets.map(e => e.id).sort()).toEqual(['beacon', 'mown-stripes']);
  expect(errors, 'page errors in profile A').toEqual([]);
  await ctxA.close();

  // ---------------------------------------------------------------- profile B: fresh, open, export
  const ctxB = await browser.newContext({ acceptDownloads: true, viewport: { width: 1600, height: 1000 } });
  const pb = await ctxB.newPage();
  pb.on('pageerror', e => errors.push(e.message));
  await openEditor(pb);
  await waitAutotile(pb);
  await pb.getByRole('tab', { name: 'Custom' }).click();
  await expect(pb.locator('button.swatch', { hasText: 'Beacon' })).toHaveCount(0);
  const chooser = pb.waitForEvent('filechooser');
  await fileMenu(pb, 'Open course XML…');
  await (await chooser).setFiles(xmlPath);
  await expect(pb.locator('[aria-live]').filter({ hasText: 'added to your library' }).first()).toBeAttached({ timeout: 20_000 }).catch(() => {});
  await expect(pb.locator('button.swatch', { hasText: 'Beacon' })).toBeVisible({ timeout: 20_000 });
  await expect(pb.locator('button.swatch', { hasText: 'Mown stripes' })).toBeVisible();
  const reopened = await pb.evaluate("(() => { const h = window.__ntm.course.holes[0]; let n = 0; for (const w of h.terrain) if ((w & 0xc000) === 0x8000) n++; return { name: window.__ntm.course.meta.name, n, objs: h.objects.map(o => o.asset) }; })()") as { name: string; n: number; objs: string[] };
  expect(reopened).toEqual({ name: 'Custom Assets', n: painted.n, objs });
  await pb.waitForTimeout(300);
  await shot(pb, '04-reopened-fresh-profile');

  await pb.getByRole('button', { name: 'Export ROM…' }).click();
  const ex = pb.locator('dialog.export');
  await expect(ex).toBeVisible();
  const sel = ex.getByLabel('Course for the USA slot');
  const optLabel = (await sel.locator('option').filter({ hasText: 'Custom Assets' }).first().textContent())!.trim();
  await sel.selectOption({ label: optLabel });
  await expect(ex.locator('.budget')).toContainText('Custom terrain textures', { timeout: 20_000 });
  await expect(ex.locator('.budget')).toContainText('Custom objects');
  await shot(pb, '05-export-dialog-budgets');
  await expect(ex.getByRole('button', { name: 'Build ROM set' })).toBeEnabled({ timeout: 30_000 });
  await ex.getByRole('button', { name: 'Build ROM set' }).click();
  await expect(ex.getByText('Your ROM set is ready')).toBeVisible({ timeout: 240_000 });
  await shot(pb, '06-export-ready');
  const dz = pb.waitForEvent('download');
  await ex.getByRole('button', { name: /turfmast\.zip/ }).click();
  const out = new Uint8Array(readFileSync(await (await dz).path()));
  writeFileSync(SHOTS + '/exported-turfmast.zip', out);
  expect(errors, 'page errors').toEqual([]);
  await ctxB.close();

  // ---------------------------------------------------------------- checks in Node
  const orig = unzipSync(new Uint8Array(readFileSync(ROM))), exp = unzipSync(out);
  // the same course from the saved file alone (embedded assets only, as the worker sees it)
  const romN = await RomSet.fromZip(new Uint8Array(readFileSync(ROM)));
  const { options, issues } = toAssignments([{ slot: 0, course: saved }], romN);
  expect(issues.filter(i => i.level === 'error')).toEqual([]);
  expect(options.customAssets?.has('user:beacon')).toBe(true);
  const tex = options.customTerrain!.textures.get('user:mown-stripes')!;
  expect(tex, 'texture planned').toBeTruthy();
  expect(tex.ids.length).toBe(tex.geometry.variants);
  const ref = await buildExport(romN, [{ slot: 0, course: saved }]);
  expect(ref.ok, (ref.issues ?? []).map(i => i.message).join(' | ')).toBe(true);
  expect(ref.report?.custom?.records, 'bridge accepted the custom object').toBeGreaterThan(0);
  expect(ref.report?.customTerrain?.tiles, 'texture tiles written').toBe(tex.ids.length);
  const refFiles = unzipSync(ref.zip);
  for (const name of Object.keys(orig)) expect(Buffer.from(exp[name]!).equals(Buffer.from(refFiles[name]!)), name + ' same as the Node build from the saved XML').toBe(true);
  // the texture's terrain tiles (sprite tile 0x5000 + id) changed in C1/C2
  for (const f of ['200-c1.c1', '200-c2.c2']) {
    let changed = 0;
    for (const id of tex.ids) { const o = (0x5000 + id) * 64; if (!Buffer.from(exp[f]!.subarray(o, o + 64)).equals(Buffer.from(orig[f]!.subarray(o, o + 64)))) changed++; }
    expect(changed, f + ' texture tiles changed').toBeGreaterThan(0);
  }
  // no placeholder words reached the ROM: hole 1 of the USA slot uses the planned ids
  const { readCourse } = await import('../../src/core/course/directory');
  const { P1Image } = await import('../../src/core/rom/p1');
  const hole = readCourse(P1Image.fromFile(exp['200-p1.p1']!), 0).holes[0]!;
  const words = new Set(Array.from(hole.map));
  expect([...words].some(w => isCustomTerrainWord(w))).toBe(false);
  expect(tex.ids.some(id => [...words].some(w => (w & 0x1fff) === id))).toBe(true);

  // ---------------------------------------------------------------- optional: boot in MAME (headless, muted)
  if (process.env.NTM_E2E_MAME === '1' && existsSync('tools/mame/run.sh')) {
    const script = SHOTS + '/boot_hole1.ntmh';
    writeFileSync(script, 'INCLUDE ' + process.cwd() + '/tools/mame/scripts/lib_start_1p.ntmh\nSELECTCOURSE 0\nWAITL 0x100160 0xEBB2 4000\nWAIT 150\nSNAP tee\nPRESS A 4 80\nPRESS A 4 25\nPRESS A 4 10\nWAIT 900\nSNAP landed\nWAITL 0x100160 0xEBB2 3000\nWAIT 120\nSNAP shot2\nEXIT ok\n');
    let code = 0;
    try { execFileSync('tools/mame/run.sh', ['--zip', SHOTS + '/exported-turfmast.zip', '--out', SHOTS + '/mame', script], { stdio: 'pipe', timeout: 300_000 }); }
    catch (e) { code = (e as { status?: number }).status ?? 1; }
    expect(code, readFileSync(SHOTS + '/mame/status.txt', 'utf8')).toBe(0);
  }
});

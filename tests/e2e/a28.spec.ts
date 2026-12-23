/**
 * A28: the UI export is the core pipeline. Exports a course with a custom object, a custom texture and
 * a painted creek into USA and the original USA course copied into Germany, through the real export
 * dialog (worker), compares the download with a Node build of the same course files, and boots it in
 * MAME (headless, muted) at hole 1 of both slots when MAME is installed (NTM_E2E_MAME=0 skips).
 * Also: Germany hole 10 with an extra painted bunker shows the object-limit error before export.
 * Course files, the zip and MAME snapshots go to local/a28/e2e. Needs the real ROM (NTM_ROM).
 */
import { test, expect, type Page } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { unzipSync } from 'fflate';
import { openEditor, haveRom, ROM, BIOS } from './helpers';
import { RomSet } from '../../src/core/rom/romset';
import { courseToXml, courseFromXml } from '../../src/core/xml/course-xml';
import { embedUsedAssets } from '../../src/ui/custom-assets';
import { buildExport } from '../../src/ui/export-build';
import { readCourse } from '../../src/core/course/directory';
import { P1Image } from '../../src/core/rom/p1';
import { serializeHole } from '../../src/core/course/hole';
import { a28Course, a28Assets, usaCopy } from '../local/a28-course';
import { originalCourseModel, painter } from '../local/pipeline-build';
import { romSurfaceFn } from '../../src/core/scene3d';

test.skip(!haveRom, 'no ROM');
const OUT = 'local/a28/e2e';
mkdirSync(OUT, { recursive: true });
const shot = (p: Page, n: string) => p.screenshot({ path: OUT + '/' + n + '.png' });
const MAME = '/usr/games/mame';

async function fileMenu(page: Page, item: string) {
  await page.getByLabel('File menu').click();
  await page.getByRole('menuitem', { name: item }).click();
}
async function openXml(page: Page, path: string) {
  const chooser = page.waitForEvent('filechooser');
  await fileMenu(page, 'Open course XML…');
  await (await chooser).setFiles(path);
  await page.waitForTimeout(800);
}

test('export: custom object + texture + creek in USA, USA copied into Germany; boots in MAME', async ({ page }) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  // course files made from the user's ROM at run time (custom assets embedded, no game data)
  const rom = await RomSet.fromZip(new Uint8Array(readFileSync(ROM)));
  const { course, info } = a28Course(rom);
  const assets = a28Assets();
  const emb = await embedUsedAssets(course, ref => assets.get(ref));
  expect(emb.missing).toEqual([]);
  writeFileSync(OUT + '/a28.ntmcourse.xml', courseToXml(emb.course));
  writeFileSync(OUT + '/usa-copy.ntmcourse.xml', courseToXml(usaCopy(rom)));

  await openEditor(page);
  await openXml(page, OUT + '/a28.ntmcourse.xml');
  await openXml(page, OUT + '/usa-copy.ntmcourse.xml');
  const names = await page.evaluate('window.__ntm.courses.map(oc => oc.course.meta.name)') as string[];
  writeFileSync(OUT + '/editor-courses.json', await page.evaluate("JSON.stringify(window.__ntm.courses.map(oc => oc.course), (k, v) => v instanceof Uint16Array ? { u16: Array.from(v) } : v)") as string);
  expect(names).toContain('A28 test course');
  expect(names).toContain('USA copy');
  await page.getByRole('button', { name: 'Export ROM…' }).click();
  const dlg = page.locator('dialog.export');
  await expect(dlg).toBeVisible();
  const pick = async (slot: string, name: string) => {
    const sel = dlg.getByLabel('Course for the ' + slot + ' slot');
    const label = (await sel.locator('option').filter({ hasText: name }).first().textContent())!.trim();
    await sel.selectOption({ label });
  };
  await pick('USA', 'A28 test course');
  await pick('Germany', 'USA copy');
  await expect(dlg.locator('.budget')).toContainText('Custom objects', { timeout: 30_000 });
  await expect(dlg.locator('.budget')).toContainText('Custom terrain textures');
  await expect(dlg.locator('.budget')).toContainText('Water-crossing bands');
  await expect(dlg.locator('.export-issues li.error')).toHaveCount(0);
  await shot(page, '01-export-dialog');
  await expect(dlg.getByRole('button', { name: 'Build ROM set' })).toBeEnabled({ timeout: 30_000 });
  await dlg.getByRole('button', { name: 'Build ROM set' }).click();
  await expect(dlg.getByText('Your ROM set is ready')).toBeVisible({ timeout: 300_000 });
  await expect(dlg.locator('.budget')).toContainText('artwork');
  await expect(dlg.locator('details.verified')).toContainText('Checked after building');
  await expect(dlg.getByText(/no digit art/)).toHaveCount(0);
  await shot(page, '02-export-ready');
  for (const n of ['200-p1.p1.ips', '200-p1.p1.bps', '200-c1.c1.bps', 'Export profile (.xml)']) await expect(dlg.getByRole('button', { name: n })).toBeVisible();
  const dl = page.waitForEvent('download');
  await dlg.getByRole('button', { name: /turfmast\.zip/ }).click();
  const zipPath = OUT + '/a28-export.zip';
  copyFileSync(await (await dl).path(), zipPath);
  expect(errors, 'page errors').toEqual([]);

  // the same course files built in Node (as the worker sees them) give the same files
  const out = unzipSync(new Uint8Array(readFileSync(zipPath)));
  const romN = await RomSet.fromZip(new Uint8Array(readFileSync(ROM)));
  const ref = await buildExport(romN, [
    { slot: 0, course: courseFromXml(readFileSync(OUT + '/a28.ntmcourse.xml', 'utf8')) },
    { slot: 1, course: courseFromXml(readFileSync(OUT + '/usa-copy.ntmcourse.xml', 'utf8')) }]);
  expect(ref.ok, ref.issues.map(i => i.message).join(' | ')).toBe(true);
  const refFiles = unzipSync(ref.zip);
  for (const name of Object.keys(refFiles)) expect(Buffer.from(out[name]!).equals(Buffer.from(refFiles[name]!)), name + ' same as the Node build').toBe(true);
  const p1 = P1Image.fromFile(out['200-p1.p1']!);
  const usa = readCourse(rom.originalP1(), 0).holes, ger = readCourse(p1, 1).holes;
  ger.forEach((h, i) => expect(Buffer.from(serializeHole(h, 0)).equals(Buffer.from(serializeHole(usa[i]!, 0))), 'Germany hole ' + (i + 1) + ' = USA').toBe(true));
  const h1 = readCourse(p1, 0).holes[0]!;
  expect(h1.markers.some(m => m.a <= info.creekRow * 16 + 64 && m.b >= info.creekRow * 16 + 64), 'creek water crossing').toBe(true);
  expect(h1.objects.some(o => o.x === info.cactus.x && o.y === info.cactus.y), 'custom object record').toBe(true);

  // MAME (headless, muted): hole 1 of both slots, tee view once the banner has gone
  if (process.env.NTM_E2E_MAME !== '0' && existsSync(MAME) && existsSync(BIOS) && existsSync('tools/mame/run.sh')) {
    for (const slot of [0, 1]) {
      const script = OUT + '/hole1_slot' + slot + '.ntmh';
      writeFileSync(script, 'INCLUDE ' + process.cwd() + '/tools/mame/scripts/lib_start_1p.ntmh\nGOTO 1\nSELECTCOURSE ' + slot + '\nWAITL 0x100160 0xEBB2 3000\nWAIT 90\nSNAP tee\nWAIT 300\nSNAP clear\nEXIT ok\n');
      let code = 0;
      try { execFileSync('tools/mame/run.sh', ['--zip', zipPath, '--out', OUT + '/mame_slot' + slot, script], { stdio: 'pipe', timeout: 300_000 }); }
      catch (e) { code = (e as { status?: number }).status ?? 1; }
      expect(code, readFileSync(OUT + '/mame_slot' + slot + '/status.txt', 'utf8')).toBe(0);
      expect(existsSync(OUT + '/mame_slot' + slot + '/snap/clear.png')).toBe(true);
    }
  }
});

test('Germany hole 10 with an extra painted bunker: object-limit error before export', async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const rom = await RomSet.fromZip(new Uint8Array(readFileSync(ROM)));
  const c = originalCourseModel(rom, 1, { shortName: 'GERMANY', label: 'GERMANY' });
  c.meta.name = 'Germany bunker';
  const h = c.holes[9]!;
  const surf = romSurfaceFn(rom.originalP1()), pt = painter(rom);
  let spot: [number, number] | undefined;
  for (let y = 10; y < h.height - 10 && !spot; y += 2) for (let x = 5; x < h.width - 5; x++) {
    let ok = true;
    for (let dy = -3; dy <= 3 && ok; dy++) for (let dx = -3; dx <= 3; dx++) if (surf(h.terrain[(y + dy) * h.width + x + dx]!, 8, 8) !== 1) { ok = false; break; }
    if (ok) { spot = [x, y]; break; }
  }
  expect(spot).toBeDefined();
  pt.invalidate(h);
  pt.dab(h, spot![0] + 0.5, spot![1] + 0.5, 1.8, 0x0b, (k, v) => { h.terrain[k] = v; });
  writeFileSync(OUT + '/germany-bunker.ntmcourse.xml', courseToXml(c));
  await openEditor(page);
  await openXml(page, OUT + '/germany-bunker.ntmcourse.xml');
  const panel = page.locator('.panel.issues');
  await expect(panel).toContainText(/would have 46 object records/, { timeout: 20_000 });
  await expect(panel).toContainText('3D-view stamps');
  await shot(page, '03-germany10-checks');
  writeFileSync(OUT + '/germany-step.txt', 'before export click ' + new Date().toISOString());
  await page.getByRole('button', { name: 'Export ROM…' }).click({ timeout: 20_000 });
  writeFileSync(OUT + '/germany-step.txt', 'after export click ' + new Date().toISOString());
  const dlg = page.locator('dialog.export');
  await expect(dlg).toBeVisible({ timeout: 20_000 });
  // the open course starts in the USA slot: keep USA, put the course into Germany instead
  await dlg.getByLabel('Course for the USA slot').selectOption({ label: 'Keep original USA course' });
  const sel = dlg.getByLabel('Course for the Germany slot');
  await sel.selectOption({ label: (await sel.locator('option').filter({ hasText: 'Germany bunker' }).first().textContent())!.trim() });
  await expect(dlg.locator('.export-issues li.error')).toContainText(/3D-view stamps/, { timeout: 30_000 });
  await expect(dlg.getByRole('button', { name: 'Build ROM set' })).toBeDisabled();
  await shot(page, '04-germany10-export');
  expect(errors, 'page errors').toEqual([]);
});

/**
 * Custom theme manager in the real editor (A32): open the manager from the hole inspector, make a
 * theme from a picture (procedurally generated here: our own art, no game data), use it on hole 1,
 * export / delete / re-import it as .ntmtheme.xml, check that a game theme's "New theme on this
 * base" copies settings only, see the band in the playtest's game view, save the course with the
 * theme embedded and build the ROM from the saved file in Node (sprite tiles, palettes, patch).
 * With NTM_E2E_MAME=1 the export is booted in MAME (headless, muted). Needs the user's ROM (NTM_ROM).
 * Screenshots go to local/a32/<browser>.
 */
import { test, expect, type Page } from '@playwright/test';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { openEditor, haveRom, ROM } from './helpers';
import { encodePng } from '../../src/core/customassets/png-encode';
import { createImage } from '../../src/core/gfx/image';
import { courseFromXml } from '../../src/core/xml/course-xml';
import { RomSet } from '../../src/core/rom/romset';
import { buildExport } from '../../src/ui/export-build';
import { themesFromXml } from '../../src/core/themes-custom/xml';

test.skip(!haveRom, 'no ROM');

/** Original procedural panorama, 1024x192 (the editor scales it): magenta-to-orange sky, teal hills. */
function panoramaPng(): Buffer {
  const w = 1024, h = 192, img = createImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    const hill = 130 + 22 * Math.sin((x / w) * Math.PI * 2 * 3) + 10 * Math.sin((x / w) * Math.PI * 2 * 7);
    const t = y / h;
    const c = y > hill ? [20, 120, 110] : [Math.round(200 + 50 * t), Math.round(40 + 120 * t), Math.round(160 - 120 * t)];
    img.data[o] = c[0]!; img.data[o + 1] = c[1]!; img.data[o + 2] = c[2]!; img.data[o + 3] = 255;
  }
  return Buffer.from(encodePng(img));
}

async function fileMenu(page: Page, item: string) {
  await page.getByLabel('File menu').click();
  await page.getByRole('menuitem', { name: item }).click();
}

test('theme manager: create from a picture, apply, export / import, embed, build', async ({ browser, browserName }) => {
  test.setTimeout(420_000);
  const SHOTS = 'local/a32/' + browserName;
  mkdirSync(SHOTS, { recursive: true });
  const shot = (p: Page, n: string) => p.screenshot({ path: SHOTS + '/' + n + '.png' });
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await openEditor(page);
  await page.evaluate("(() => { const s = window.__ntm; s.course.meta.name = 'Theme Test'; s.course.meta.shortName = 'THEMES'; s.course.meta.label = 'DUSK'; })()");

  // ---------------------------------------------------------------- open the manager from the hole inspector
  await page.getByTestId('open-themes').click();
  const mgr = page.locator('dialog[aria-label="Theme manager"]');
  await expect(mgr).toBeVisible();
  await expect(mgr.locator('.theme-row[data-theme^="game:"]')).toHaveCount(4);
  await expect(mgr.locator('.theme-row:not([data-theme^="pack:third-party-"])')).toHaveCount(4);
  await expect(mgr.locator('.theme-row.current')).toHaveAttribute('data-theme', /game:theme\//);
  await shot(page, '01-manager');

  // a game theme: "New theme on this base" copies the settings, never the picture
  await mgr.locator('.theme-row[data-theme="game:theme/japan"]').getByTestId('theme-duplicate').click();
  let ed = page.locator('dialog[aria-label="New theme"]');
  await expect(ed).toBeVisible();
  await expect(ed.getByTestId('theme-base')).toHaveValue('2');
  await expect(ed.getByTestId('theme-save')).toBeDisabled();
  await expect(ed.getByTestId('theme-errors')).toContainText('Load a picture');
  await ed.getByRole('button', { name: 'Cancel' }).click();
  await expect(ed).toBeHidden();

  // ---------------------------------------------------------------- new theme from a picture
  await mgr.getByTestId('theme-new').click();
  ed = page.locator('dialog[aria-label="New theme"]');
  await ed.getByTestId('theme-picture-input').setInputFiles({ name: 'dusk.png', mimeType: 'image/png', buffer: panoramaPng() });
  await expect(ed.getByTestId('theme-stats')).toContainText('of 192 tiles', { timeout: 20_000 });
  await ed.getByTestId('theme-name').fill('Dusk hills');
  await ed.getByTestId('theme-base').selectOption('2');
  await ed.getByTestId('theme-palettes').selectOption('3');
  await ed.getByTestId('theme-ground').selectOption('snow');
  await expect(ed.getByTestId('theme-stats')).toContainText('3 palette(s)');
  await shot(page, '02-theme-editor');
  await expect(ed.getByTestId('theme-save')).toBeEnabled();
  await ed.getByTestId('theme-save').click();
  await expect(ed).toBeHidden();
  const row = mgr.locator('.theme-row[data-theme="user:dusk-hills"]');
  await expect(row).toBeVisible();
  await expect(row).toContainText('Japan scenery');

  // ---------------------------------------------------------------- use on hole 1
  await row.getByTestId('theme-apply-hole').click();
  expect(await page.evaluate('window.__ntm.course.holes[0].theme')).toBe('user:dusk-hills');
  expect(await page.evaluate('window.__ntm.course.holes[1].theme')).toMatch(/^game:/);
  await expect(row).toContainText('Used by 1 hole');

  // ---------------------------------------------------------------- export, delete, import again
  const dl = page.waitForEvent('download');
  await row.getByTestId('theme-export').click();
  const themePath = SHOTS + '/dusk-hills.ntmtheme.xml';
  writeFileSync(themePath, readFileSync(await (await dl).path()));
  const exported = themesFromXml(readFileSync(themePath, 'utf8'));
  expect(exported.map(t => [t.id, t.kind, t.behaviour])).toEqual([['dusk-hills', 'backdrop', { kind: 'theme', base: 2, palettes: 3, ground: 'snow' }]]);
  page.once('dialog', d => void d.accept());
  await row.getByTestId('theme-delete').click();
  await expect(mgr.locator('.theme-row[data-theme="user:dusk-hills"]')).toHaveCount(0);
  const chooser = page.waitForEvent('filechooser');
  await mgr.getByTestId('theme-import').click();
  await (await chooser).setFiles(themePath);
  await expect(mgr.getByTestId('theme-status')).toContainText('Imported 1 theme');
  await expect(mgr.locator('.theme-row[data-theme="user:dusk-hills"]')).toBeVisible();
  await shot(page, '03-manager-with-theme');
  await mgr.getByRole('button', { name: 'Close' }).click();

  // the inspector lists it and shows it selected
  const sel = page.locator('.field', { hasText: 'Theme (backdrop' }).locator('select');
  await expect(sel).toHaveValue('user:dusk-hills');
  await expect(sel.locator('option[value="user:dusk-hills"]')).toHaveText('Dusk hills');

  // ---------------------------------------------------------------- playtest: the game view shows the new sky
  await page.getByRole('tab', { name: /Playtest/ }).click();
  const pv = page.locator('.ntm-pv');
  await expect(pv).toBeVisible();
  await expect(pv).toHaveAttribute('data-image', 'export', { timeout: 60_000 });
  await page.waitForTimeout(800);
  const pink = await page.evaluate("(() => { const c = document.querySelectorAll('.ntm-pv canvas')[1]; const d = c.getContext('2d').getImageData(0, 0, c.width, Math.floor(c.height / 6)).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 170 && d[i + 2] > 60 && d[i + 1] < 140) n++; return n / (d.length / 4); })()") as number;
  await pv.locator('canvas').nth(1).screenshot({ path: SHOTS + '/04-playtest-game-view.png' });
  expect(pink, 'share of the sky drawn from the custom panorama').toBeGreaterThan(0.5);
  await page.getByRole('tab', { name: 'Edit' }).click();

  // ---------------------------------------------------------------- save with the theme embedded
  const ds = page.waitForEvent('download');
  await fileMenu(page, 'Save course XML');
  const xmlPath = SHOTS + '/theme-test.ntmcourse.xml';
  writeFileSync(xmlPath, readFileSync(await (await ds).path()));
  const saved = courseFromXml(readFileSync(xmlPath, 'utf8'));
  expect(saved.embeddedAssets.map(e => e.id)).toEqual(['dusk-hills']);
  expect(saved.holes[0]!.theme).toBe('user:dusk-hills');
  expect(errors, 'page errors').toEqual([]);
  await ctx.close();

  // ---------------------------------------------------------------- build from the saved file (Node, embedded theme only)
  const rom = await RomSet.fromZip(new Uint8Array(readFileSync(ROM)));
  const built = await buildExport(rom, [{ slot: 0, course: saved }]);
  expect(built.ok, (built.issues ?? []).map(i => i.message).join(' | ')).toBe(true);
  expect(built.report?.customThemes?.patched).toBe(true);
  expect(built.report?.customThemes?.themes.map(t => t.ref)).toEqual(['user:dusk-hills']);
  expect(built.report?.customThemes?.grounds).toEqual(['snow']);
  expect(built.budget.some(b => b.label.startsWith('Custom themes'))).toBe(true);
  expect(built.changed.map(c => c.name).sort()).toEqual(expect.arrayContaining(['200-c1.c1', '200-c2.c2', '200-p1.p1']));
  writeFileSync(SHOTS + '/exported-turfmast.zip', built.zip);

  if (process.env.NTM_E2E_MAME === '1' && existsSync('tools/mame/run.sh')) {
    const script = SHOTS + '/boot_hole1.ntmh';
    writeFileSync(script, 'INCLUDE ' + process.cwd() + '/tools/mame/scripts/lib_start_1p.ntmh\nSELECTCOURSE 0\nWAITL 0x100160 0xEBB2 4000\nWAIT 150\nSNAP tee\nHOLD RIGHT 60\nWAIT 90\nSNAP turned\nEXIT ok\n');
    let code = 0;
    try { execFileSync('tools/mame/run.sh', ['--zip', SHOTS + '/exported-turfmast.zip', '--out', SHOTS + '/mame', script], { stdio: 'pipe', timeout: 300_000 }); }
    catch (e) { code = (e as { status?: number }).status ?? 1; }
    expect(code, readFileSync(SHOTS + '/mame/status.txt', 'utf8')).toBe(0);
  }
});

/**
 * A17: per-hole themes, course names/titles/yardage, the artwork panel and the in-browser emulator.
 * Headless Chromium with --mute-audio; the emulator is started with -sound none. Desktop MAME runs
 * only through tools/mame/run.sh (headless, muted). Screenshots go to local/a17.
 */
import { test, expect, type Page } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { deflateSync, crc32 } from 'node:zlib';
import { unzipSync } from 'fflate';
import { openEditor, haveRom, ROM, BIOS } from './helpers';
import { P1Image } from '../../src/core/rom/p1';
import { readBestScoreName, readYardage } from '../../src/core/identity';
import { SLOT_THEME_TABLES } from '../../src/core/export/themes';

test.skip(!haveRom, 'no ROM');
const SHOTS = 'local/a17';
mkdirSync(SHOTS, { recursive: true });
const shot = (p: Page, n: string) => p.screenshot({ path: SHOTS + '/' + n + '.png' });

function tinyPng(w: number, h: number, rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = (x * 8) & 255 ^ rgb[0]; raw[o + 1] = rgb[1]; raw[o + 2] = (y * 8) & 255 ^ rgb[2]; }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function holeTheme(page: Page, hole: number, label: RegExp) {
  await page.locator('.strip button').nth(hole - 1).click();
  const sel = page.getByLabel('Theme (backdrop, sky and colours)');
  const opt = sel.locator('option').filter({ hasText: label }).first();
  await sel.selectOption(await opt.getAttribute('value') ?? '');
}

test('themes, names, titles and yardage: XML round trip and exported ROM', async ({ page }) => {
  test.setTimeout(400_000);
  await openEditor(page);
  await page.evaluate("(() => { const s = window.__ntm; s.course.meta.name = 'Pine Dunes'; })()");
  // per-hole scenery from three courses
  await holeTheme(page, 1, /Japan/); await holeTheme(page, 2, /Australia/); await holeTheme(page, 3, /Germany/);
  // yardage override on hole 1 (the automatic estimate is shown as the placeholder)
  await page.locator('.strip button').nth(0).click();
  const yards = page.getByLabel('Yardage shown in the game');
  await expect(yards).toHaveAttribute('placeholder', /\d+/);
  await yards.fill('321');
  // course settings: names, titles, music follows the scenery, Germany voice line
  await page.getByRole('button', { name: 'Course settings', exact: true }).click();
  const dlg = page.locator('dialog[open]');
  await dlg.getByLabel(/In-game name/).fill('PINEDUNE');
  await dlg.getByLabel(/Country label/).fill('PINE DUNES');
  await dlg.getByLabel('Stroke-play tournament title').fill('pine dunes classic');
  await dlg.getByLabel('Music').selectOption('holes');
  await dlg.getByLabel('Course voice line').selectOption({ label: 'Germany' });
  await shot(page, 'course-settings');
  await expect(dlg.getByLabel('Stroke-play tournament title')).toHaveValue('PINE DUNES CLASSIC');
  await page.keyboard.press('Escape');
  // save the course XML and check the new elements
  const dl = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  const xml = readFileSync(await (await dl).path(), 'utf8');
  writeFileSync(SHOTS + '/pine-dunes.ntmcourse.xml', xml);
  expect(xml).toContain('<themes music="holes" voice="germany"/>');
  expect(xml).toMatch(/strokeTitle="PINE DUNES CLASSIC"/);
  expect(xml).toMatch(/<hole number="1"[^>]*theme="game:theme\/japan"[^>]*yardage="321"/);
  expect(xml).toMatch(/<hole number="2"[^>]*theme="game:theme\/australia"/);
  // open it again in a new tab: same course
  await page.locator('details.menu summary').click();
  await page.getByRole('menuitem', { name: /Paste course XML/ }).click();
  await page.locator('dialog[open] textarea').fill(xml);
  await page.locator('dialog[open]').getByRole('button', { name: 'Open' }).click();
  const back = await page.evaluate("(() => { const c = window.__ntm.course; return { themes: c.themes, t: c.holes.slice(0, 3).map(h => h.theme), y: c.holes[0].yardage, title: c.meta.strokeTitle, tabs: window.__ntm.courses.length }; })()") as { themes: unknown; t: string[]; y: number; title: string; tabs: number };
  expect(back.tabs).toBe(2);
  expect(back.themes).toEqual({ music: 'holes', voice: 1 });
  expect(back.t).toEqual(['game:theme/japan', 'game:theme/australia', 'game:theme/germany']);
  expect(back.y).toBe(321); expect(back.title).toBe('PINE DUNES CLASSIC');

  // export the reopened course into the USA slot
  await page.getByRole('button', { name: 'Export ROM…' }).click();
  const ex = page.locator('dialog.export');
  await ex.getByLabel('Course for the USA slot').selectOption({ index: 2 });
  await expect(ex.getByText(/Water-crossing bands \(shared by all courses/)).toBeVisible({ timeout: 20_000 });
  await ex.getByRole('button', { name: 'Build ROM set' }).click();
  await expect(ex.getByText('Your ROM set is ready')).toBeVisible({ timeout: 240_000 });
  await expect(ex.getByText(/USA artwork: sprite tiles \(C-ROM\)/)).toBeVisible();
  await shot(page, 'export-with-identity');
  const zdl = page.waitForEvent('download');
  await ex.getByRole('button', { name: /turfmast\.zip/ }).click();
  const zip = new Uint8Array(readFileSync(await (await zdl).path()));
  writeFileSync(SHOTS + '/pine-dunes-turfmast.zip', zip);
  const orig = unzipSync(new Uint8Array(readFileSync(ROM))), exp = unzipSync(zip);
  const a = P1Image.fromFile(orig['200-p1.p1']!), b = P1Image.fromFile(exp['200-p1.p1']!);
  // names: new 8-char best-score name in the USA slot, the others untouched
  expect(readBestScoreName(b, 0)).toBe('PINEDUNE');
  for (const s of [1, 2, 3]) expect(readBestScoreName(b, s)).toBe(readBestScoreName(a, s));
  expect(readYardage(b, 0, 1).trim()).toBe('321');
  // artwork went into the sprite ROMs
  for (const f of ['200-c1.c1', '200-c2.c2']) expect(Buffer.from(exp[f]!).equals(Buffer.from(orig[f]!)), f + ' changed').toBe(false);
  // themes: the visual and music tables (128 bytes each, slot row first) hold the per-hole choices
  const holes = [2, 3, 1, ...Array(15).fill(0)];
  const row = Buffer.from([holes[0], ...holes, ...Array(13).fill(holes[0])]);
  const where = Buffer.from(b.bytes).indexOf(row);
  expect(where, 'visual theme row in P1').toBeGreaterThan(0);
  expect(Buffer.from(b.bytes.subarray(where + 128, where + 160)).equals(row), 'music follows the scenery').toBe(true);
  expect(Buffer.from(a.bytes).indexOf(row)).toBe(-1);
  // voice line of the USA slot now plays Germany's
  const v = SLOT_THEME_TABLES.voice[0]!;
  expect(b.u16(v.addr)).toBe(a.u16(v.addr + v.size));

  // boot it in desktop MAME (headless, muted) to the course select screen and keep the snapshot
  if (existsSync('/usr/games/mame') && existsSync(BIOS)) {
    const script = SHOTS + '/select.ntmh';
    writeFileSync(script, 'INCLUDE ' + process.cwd() + '/tools/mame/scripts/lib_start_1p.ntmh\nWAIT 60\nSNAP select\nEXIT ok\n');
    let code = 0;
    try { execFileSync('tools/mame/run.sh', ['--zip', SHOTS + '/pine-dunes-turfmast.zip', '--out', SHOTS + '/mame', script], { stdio: 'pipe', timeout: 240_000 }); }
    catch (e) { code = (e as { status?: number }).status ?? 1; }
    expect(code, readFileSync(SHOTS + '/mame/status.txt', 'utf8')).toBe(0);
    copyFileSync(SHOTS + '/mame/snap/select.png', SHOTS + '/mame-course-select.png');
  }
});

test('course artwork panel: previews, controls, replace and reset', async ({ page }) => {
  test.setTimeout(240_000);
  await openEditor(page);
  await page.evaluate("(() => { const s = window.__ntm; s.course.meta.shortName = 'SEASIDE'; s.course.meta.label = 'SEASIDE'; })()");
  await page.locator('details.menu summary').click();
  await page.getByRole('menuitem', { name: /Course artwork/ }).click();
  const d = page.locator('dialog.artwork');
  await expect(d.locator('figure.art-item')).not.toHaveCount(0, { timeout: 120_000 });
  const keys = await d.locator('figure.art-item').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.key));
  for (const k of ['holePicture/1', 'strip/18', 'hudLabel/1', 'parRow/front', 'parRow/back', 'banner/stroke', 'banner/match', 'logo/emblem', 'logo/text', 'panel/map', 'panel/label', 'card/photo', 'card/name'])
    expect(keys, k).toContain(k);
  await shot(page, 'artwork-panel');
  // featured hole + camera + dither regenerate
  await d.getByLabel('Featured hole').selectOption('5');
  await d.getByLabel('Colours').selectOption('none');
  await expect(d.locator('p[aria-live]')).toContainText('pictures for the', { timeout: 120_000 });
  // replace the card photo with a PNG, then reset it
  writeFileSync(SHOTS + '/replacement.png', tinyPng(64, 48, [200, 40, 90]));
  const fig = d.locator('figure.art-item[data-key="card/photo"]');
  const chooser = page.waitForEvent('filechooser');
  await fig.getByRole('button', { name: 'Choose thumbnail…' }).click();
  await page.getByTestId('thumb-choose').click();
  await (await chooser).setFiles(SHOTS + '/replacement.png');
  await page.getByTestId('thumb-save').click();
  await expect(d.locator('figure.art-item[data-key="card/photo"]')).toContainText('your image', { timeout: 120_000 });
  const art = await page.evaluate("(() => { const c = window.__ntm.course; return { o: c.artwork.overrides['card/photo'], n: c.embeddedAssets.length, f: c.artwork.featuredHole, d: c.artwork.dither }; })()") as { o: string; n: number; f: number; d: string };
  expect(art.o).toMatch(/^user:art-card-photo-/); expect(art.n).toBe(1); expect(art.f).toBe(5); expect(art.d).toBe('none');
  await shot(page, 'artwork-replaced');
  await d.locator('figure.art-item[data-key="card/photo"]').getByRole('button', { name: 'Reset' }).click();
  await expect(d.locator('figure.art-item[data-key="card/photo"]')).not.toContainText('your image', { timeout: 120_000 });
  expect(await page.evaluate('window.__ntm.course.embeddedAssets.length')).toBe(0);
});

test('playtest mode: play one shot on an imported original hole', async ({ page }) => {
  test.setTimeout(180_000);
  await openEditor(page);
  await page.getByRole('button', { name: 'Import original…' }).click();
  const sel = page.locator('dialog[open] select');
  await sel.selectOption(await sel.locator('option').filter({ hasText: /USA — hole 1 / }).first().getAttribute('value') ?? '0');
  await page.locator('dialog[open]').getByRole('button', { name: 'Import' }).click();
  await page.getByRole('tab', { name: /Playtest/ }).click();
  const pv = page.locator('.play-host .ntm-pv');
  await expect(pv).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.map-host')).toBeHidden();
  await shot(page, 'playtest-start');
  const strokes = pv.locator('[data-k="strokes"]');
  const before = (await strokes.textContent())?.trim();
  // one shot: Space starts the meter, sets power, then accuracy
  await pv.focus();
  await page.keyboard.press('Space'); await page.waitForTimeout(700);
  await page.keyboard.press('Space'); await page.waitForTimeout(500);
  await page.keyboard.press('Space');
  await expect(strokes).not.toHaveText(before ?? '', { timeout: 30_000 });
  await page.waitForTimeout(6000);   // let the ball land and the camera follow
  await shot(page, 'playtest-after-shot');
  // leaving playtest destroys it and the editor keys work again
  await page.getByRole('tab', { name: 'Edit' }).click();
  await expect(page.locator('.play-host .ntm-pv')).toHaveCount(0);
  await expect(page.locator('.map-host')).toBeVisible();
  expect(await page.evaluate("document.body.classList.contains('playtesting')")).toBe(false);
});

test('emulator panel: clear message when the emulator files are missing', async ({ page }) => {
  test.skip(!existsSync(BIOS), 'no BIOS');
  await page.route('**/emu/player.html', r => r.fulfill({ status: 404, body: 'missing' }));
  await openEditor(page);
  await page.getByRole('button', { name: 'Test ▶' }).click();
  const d = page.locator('dialog.emu');
  const chooser = page.waitForEvent('filechooser');
  await d.getByRole('button', { name: 'Choose neogeo.zip…' }).click();
  await (await chooser).setFiles(BIOS);
  await d.getByRole('button', { name: 'Boot to course select' }).click();
  await expect(d.locator('.emu-fallback')).toContainText('The emulator files are not available', { timeout: 60_000 });
  await expect(d.locator('.emu-fallback')).toContainText('mame turfmast');
  await expect(d.locator('.gpl')).toContainText('GNU General Public License');
  await shot(page, 'emulator-missing');
});

test('emulator panel boots the exported set and reaches the chosen hole', async ({ page }) => {
  test.skip(!existsSync('dist/emu/ntmneo.wasm') || !existsSync(BIOS), 'no dist/emu (npm run build:emu) or no BIOS');
  test.setTimeout(600_000);
  await openEditor(page);
  // a custom course with Japan's hole 4 as hole 3, assigned to the Germany slot
  await page.locator('.strip button').nth(2).click();
  await page.getByRole('button', { name: 'Import original…' }).click();
  const sel = page.locator('dialog[open] select');
  await sel.selectOption(await sel.locator('option').filter({ hasText: /Japan — hole 4 / }).first().getAttribute('value') ?? '0');
  await page.locator('dialog[open]').getByRole('button', { name: 'Import' }).click();
  await page.evaluate("(() => { const s = window.__ntm; s.course.meta.preferredSlot = 1; s.course.meta.shortName = 'EMUTEST'; s.course.meta.label = 'EMULAND'; })()");
  await page.getByRole('button', { name: 'Test ▶' }).click();
  const d = page.locator('dialog.emu');
  await expect(d.getByLabel('Course in the Germany slot')).toHaveValue(/.+/);
  const chooser = page.waitForEvent('filechooser');
  await d.getByRole('button', { name: 'Choose neogeo.zip…' }).click();
  await (await chooser).setFiles(BIOS);
  await d.getByLabel('Course to jump to').selectOption('1');
  await d.getByLabel('Hole to jump to').selectOption('3');
  await d.getByRole('button', { name: 'Build and play' }).click();
  await expect(d).toHaveAttribute('data-emu-hole', '1:3', { timeout: 540_000 });
  await page.waitForTimeout(3000);
  await d.locator('.emu-stage').screenshot({ path: SHOTS + '/emulator-hole.png' });
  await shot(page, 'emulator-panel');
  writeFileSync(SHOTS + '/emulator-log.txt', await d.locator('.emu-log').textContent() ?? '');
});

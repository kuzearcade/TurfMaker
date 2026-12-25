/** Christmas ROM in one click, and importing a MIDI file. Needs the user's ROM (NTM_ROM). Screenshots go to local/music. */
import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chooseZip, openEditor, haveRom, ROM, BIOS } from './helpers';
import { writeMidi } from '../../src/core/music/midi';

test.skip(!haveRom, 'no ROM');
const OUT = 'local/music'; mkdirSync(OUT, { recursive: true });

test('one click from the start page to the Christmas ROM', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto('/#christmas');
  await expect(page.getByRole('heading', { name: 'Play the Christmas courses' })).toBeVisible();
  await page.screenshot({ path: OUT + '/1-start.png' });
  await chooseZip(page, ROM);
  const dl = page.waitForEvent('download', { timeout: 180_000 });
  await page.getByRole('button', { name: 'Make the Christmas ROM' }).click();
  const f = await dl; expect(f.suggestedFilename()).toBe('turfmast.zip');
  await f.saveAs(OUT + '/turfmast.zip');
  expect(readFileSync(OUT + '/turfmast.zip').length).toBeGreaterThan(5_000_000);
  await expect(page.getByText('How to play it')).toBeVisible();
  await page.screenshot({ path: OUT + '/2-done.png', fullPage: true });
  await page.getByRole('button', { name: 'Open the editor' }).click();
  await expect(page.locator('.toolbar')).toBeVisible({ timeout: 60_000 });
  expect(errors).toEqual([]);
});

test('test the Christmas ROM in the browser from the start page', async ({ page, browserName }) => {
  test.skip(!existsSync(BIOS) || !existsSync('dist/emu/ntmneo.wasm'), 'no BIOS or no dist/emu (npm run build:emu)');
  test.setTimeout(240_000);
  await page.goto('/?e2e#christmas');
  await chooseZip(page, ROM);
  await page.getByRole('button', { name: 'Test the Christmas ROM in browser' }).click();
  const d = page.locator('dialog.emu');
  await expect(d.getByRole('heading', { name: 'Test the Christmas ROM' })).toBeVisible();
  await expect(d.getByLabel('Course in the Australia slot').locator('option:checked')).toHaveText('North Pole');
  const ch = page.waitForEvent('filechooser'); await d.getByRole('button', { name: 'Choose neogeo.zip…' }).click(); await (await ch).setFiles(BIOS);
  await expect(d).toHaveAttribute('data-emu-hole', '0:1', { timeout: 180_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: OUT + '/6-emulator-' + browserName + '.png' });
  await d.getByRole('button', { name: 'Close' }).click();
  await expect(d).toHaveCount(0);
});

test('import a MIDI file, listen, use it, export', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', e => errors.push(String(e)));
  writeFileSync(OUT + '/my_tune.mid', writeMidi({ bpm: 120, bar: [4, 4], loopEnd: 8, tracks: [
    { name: 'Lead', channel: 0, program: 73, notes: Array.from({ length: 8 }, (_, i) => ({ t: i, d: .9, pitch: 72 + i, vel: 100 })) },
    { name: 'Low', channel: 1, program: 32, notes: Array.from({ length: 4 }, (_, i) => ({ t: 2 * i, d: 1.5, pitch: 40, vel: 100 })) }] }, 96));
  writeFileSync(OUT + '/song.mp3', 'ID3 not a midi file');
  await openEditor(page);
  await page.getByLabel('File menu').click(); await page.getByRole('menuitem', { name: 'Music…' }).click();
  const dlg = page.locator('dialog.music');
  await expect(dlg.locator('.tp-music')).toHaveCount(6);
  await page.screenshot({ path: OUT + '/3-music.png' });

  let ch = page.waitForEvent('filechooser'); await dlg.getByRole('button', { name: 'Import MIDI file…' }).click();
  await (await ch).setFiles(OUT + '/song.mp3');
  await expect(page.getByText('Recordings and tracker modules cannot be converted')).toBeVisible();
  await page.locator('dialog', { hasText: 'This file cannot be used' }).getByRole('button', { name: 'Close' }).click();

  ch = page.waitForEvent('filechooser'); await dlg.getByRole('button', { name: 'Import MIDI file…' }).click();
  await (await ch).setFiles(OUT + '/my_tune.mid');
  const ed = page.locator('dialog.music-editor');
  await expect(ed.getByTestId('music-name')).toHaveValue('my tune');
  await ed.getByLabel('Instrument for Lead').selectOption('celesta');
  await expect(ed.getByTestId('music-status')).toContainText('Length 0:04');
  await ed.getByTestId('music-author').fill('Me'); await ed.getByTestId('music-licence').fill('CC0-1.0');
  await ed.getByRole('button', { name: 'Listen' }).click();
  await expect(ed.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: OUT + '/4-import.png' });
  await ed.getByRole('button', { name: 'Stop' }).click();
  await ed.getByRole('button', { name: 'Save and use on this course' }).click();
  await expect(ed).toHaveCount(0);
  await expect(dlg.getByText('This course plays "my tune".')).toBeVisible();
  await dlg.locator('[data-ref="pack:third-party-music/deck-the-halls"]').getByRole('button', { name: 'Only hole 1' }).click();
  await dlg.getByRole('button', { name: 'Close' }).click();
  expect(await page.evaluate('[window.__ntm.course.themes.song, window.__ntm.course.holes[0].song]')).toEqual(['user:my-tune', 'pack:third-party-music/deck-the-halls']);
  await expect(page.getByTestId('hole-music')).toHaveValue('song:pack:third-party-music/deck-the-halls');
  await page.screenshot({ path: OUT + '/5-editor.png' });
  expect(errors).toEqual([]);
});

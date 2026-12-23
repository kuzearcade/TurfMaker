/**
 * A33: "Jump straight to this hole" in the emulator panel. Boots an exported custom set in the
 * in-browser MAME (started with -sound none; Chromium --mute-audio, Firefox volume 0), checks that
 * the tee of the chosen slot + hole is reached in seconds, that "Replay this hole" returns to the
 * tee, and that the full boot path is still there. Timings and screenshots go to local/a33.
 */
import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { openEditor, haveRom, BIOS } from './helpers';

const OUT = 'local/a33/e2e';
const DIST = process.env.NTM_DIST ?? 'dist';   // the folder the web server serves
mkdirSync(OUT, { recursive: true });

test.skip(!haveRom, 'no ROM');

test('jump straight to the hole, replay it, and the full boot option', async ({ page, browserName }) => {
  test.skip(!existsSync(DIST + '/emu/ntmneo.wasm') || !existsSync(BIOS), 'no dist/emu (npm run build:emu) or no BIOS');
  test.setTimeout(300_000);
  await openEditor(page);
  // custom course: Japan's hole 4 as hole 3, in the Germany slot
  await page.locator('.strip button').nth(2).click();
  await page.getByRole('button', { name: 'Import original…' }).click();
  const sel = page.locator('dialog[open] select');
  await sel.selectOption(await sel.locator('option').filter({ hasText: /Japan — hole 4 / }).first().getAttribute('value') ?? '0');
  await page.locator('dialog[open]').getByRole('button', { name: 'Import' }).click();
  await page.evaluate("(() => { const s = window.__ntm; s.course.meta.preferredSlot = 1; s.course.meta.shortName = 'JUMPTEST'; s.course.meta.label = 'JUMPLAND'; })()");
  await page.getByRole('button', { name: 'Test ▶' }).click();
  const d = page.locator('dialog.emu');
  const chooser = page.waitForEvent('filechooser');
  await d.getByRole('button', { name: 'Choose neogeo.zip…' }).click();
  await (await chooser).setFiles(BIOS);
  await expect(d.getByLabel('Jump straight to this hole')).toBeChecked();
  await d.getByLabel('Course to jump to').selectOption('1');
  await d.getByLabel('Hole to jump to').selectOption('3');
  await d.getByLabel('Golfer').selectOption('2');
  const t0 = Date.now();
  await d.getByRole('button', { name: 'Build and play' }).click();
  await expect(d).toHaveAttribute('data-emu-hole', '1:3', { timeout: 120_000 });
  const clickToTee = Date.now() - t0;
  const bootToTee = Number(await d.getAttribute('data-emu-tee-ms'));
  const bootToStart = Number(await d.getAttribute('data-emu-started'));
  await page.waitForTimeout(1500);
  await d.locator('.emu-stage').screenshot({ path: OUT + '/' + browserName + '-tee.png' });
  // play a bit (A starts the shot), then replay the hole
  const replay = d.getByRole('button', { name: 'Replay this hole' });
  await expect(replay).toBeEnabled();
  await d.locator('iframe.emu-frame').click();
  for (let i = 0; i < 3; i++) { await page.keyboard.down('ControlLeft'); await page.waitForTimeout(150); await page.keyboard.up('ControlLeft'); await page.waitForTimeout(600); }
  await page.waitForTimeout(3000);
  await d.locator('.emu-stage').screenshot({ path: OUT + '/' + browserName + '-after-shot.png' });
  const r0 = Date.now();
  await replay.click();
  await expect(d).toHaveAttribute('data-emu-replays', '1', { timeout: 10_000 });
  const replayMs = Date.now() - r0;
  await page.waitForTimeout(800);
  await d.locator('.emu-stage').screenshot({ path: OUT + '/' + browserName + '-replayed.png' });
  writeFileSync(OUT + '/' + browserName + '-timings.json', JSON.stringify({ clickToTee, bootToTee, bootToStart, replayMs }, null, 2));
  writeFileSync(OUT + '/' + browserName + '-log.txt', await d.locator('.emu-log').textContent() ?? '');
  expect(bootToTee).toBeLessThan(30_000);   // a few seconds normally; generous for loaded CI machines

  // the full boot path is still available: no jump, no inputs, the BIOS runs in real time
  await d.getByLabel('Jump straight to this hole').uncheck();
  await expect(d.getByLabel('Golfer')).toBeDisabled();
  await d.getByRole('button', { name: 'Build and play' }).click();
  await expect(d).toHaveAttribute('data-emu-state', 'started', { timeout: 60_000 });
  await page.waitForTimeout(6000);
  expect(await d.getAttribute('data-emu-hole')).toBeNull();
  await expect(d.getByRole('button', { name: 'Replay this hole' })).toBeDisabled();
  await d.locator('.emu-stage').screenshot({ path: OUT + '/' + browserName + '-full-boot.png' });
  await d.getByLabel('Jump straight to this hole').check();
});

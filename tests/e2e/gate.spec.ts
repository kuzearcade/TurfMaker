import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { chooseZip, openEditor, shot, haveRom, BIOS, SHOTS } from './helpers';
import { existsSync } from 'node:fs';

test('gate refuses a broken zip', async ({ page }) => {
  const p = SHOTS + '/broken.zip';
  writeFileSync(p, 'PK\x03\x04 not really a zip');
  await page.goto('/');
  await chooseZip(page, p);
  await expect(page.locator('.gate-status')).toContainText('could not be opened');
  await expect(page.getByRole('button', { name: 'Open the editor' })).toHaveCount(0);
});

test('gate refuses the BIOS zip', async ({ page }) => {
  test.skip(!existsSync(BIOS), 'no neogeo.zip');
  await page.goto('/');
  await chooseZip(page, BIOS);
  await expect(page.locator('.gate-status')).toContainText('does not contain the turfmast files');
  await expect(page.getByRole('button', { name: 'Open the editor' })).toHaveCount(0);
  await shot(page, 'gate-bios');
});

test('gate accepts the real ROM and opens the editor', async ({ page }) => {
  test.skip(!haveRom, 'no ROM');
  await openEditor(page);
  await page.waitForTimeout(1500);
  await shot(page, 'editor-open');
});

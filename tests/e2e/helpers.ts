import { expect, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdirSync } from 'node:fs';

export const ROM = process.env.NTM_ROM ?? 'mame_roms/turfmast.zip';
export const BIOS = process.env.NTM_BIOS ?? 'mame_roms/neogeo.zip';
export const haveRom = existsSync(ROM);
export const SHOTS = 'local/a11';
mkdirSync(SHOTS, { recursive: true });

export async function chooseZip(page: Page, path: string): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Choose turfmast\.zip/ }).click();
  await (await chooser).setFiles(path);
}

/** Gate -> editor with the real ROM. */
export async function openEditor(page: Page, url = '/?e2e'): Promise<void> {
  await page.goto(url);
  await chooseZip(page, ROM);
  await expect(page.locator('.gate-status')).toContainText('valid, unmodified', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Open the editor' }).click();
  await expect(page.locator('.toolbar')).toBeVisible({ timeout: 60_000 });
}

export async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: SHOTS + '/' + name + '.png' });
}

/** Run a function against the editor store (exposed with ?e2e). */
export async function withStore<T>(page: Page, fn: string): Promise<T> {
  return page.evaluate(fn) as Promise<T>;
}

export async function importHole(page: Page, label: RegExp): Promise<void> {
  await page.getByRole('button', { name: 'Import original…' }).click();
  const sel = page.locator('dialog select');
  const opt = sel.locator('option').filter({ hasText: label }).first();
  await sel.selectOption(await opt.getAttribute('value') ?? '0');
  await page.locator('dialog').getByRole('button', { name: 'Import' }).click();
  await page.waitForTimeout(400);
}

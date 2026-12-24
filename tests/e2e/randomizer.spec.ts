/** Randomize hole: dialog, seed, preview, replace and undo with the real ROM (NTM_ROM). Screenshots go to local/rnd. */
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openEditor, haveRom } from './helpers';

test.skip(!haveRom, 'no ROM');
const OUT = 'local/rnd';
mkdirSync(OUT, { recursive: true });

test('randomize hole: reproducible seed, one undo step, no problems reported', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await openEditor(page);
  const heading = page.locator('dialog.rnd h2'), info = page.getByTestId('rnd-info'), use = (p: Page) => p.locator('dialog.rnd .dlg-buttons .primary');
  const width = page.getByLabel('Width (cells)'), height = page.getByLabel('Height (cells)'), name = page.getByLabel('Name', { exact: true });
  const before = [await name.inputValue(), await width.inputValue(), await height.inputValue()];

  await page.getByRole('button', { name: 'Randomize hole…' }).click();
  await expect(heading).toHaveText('Randomize hole 1', { timeout: 30_000 });
  await expect(page.locator('.rnd-warn')).toContainText('replaces everything on hole 1');
  await page.getByLabel('Seed', { exact: true }).fill('TURF42');
  await page.getByLabel('Par', { exact: true }).last().selectOption('5');
  await expect(use(page)).toBeEnabled({ timeout: 30_000 });
  await expect(info).toContainText('par 5');
  const first = await info.innerText();
  await page.screenshot({ path: OUT + '/ui-dialog.png' });
  await page.getByTestId('reroll').click();
  await expect(use(page)).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByLabel('Seed', { exact: true })).not.toHaveValue('TURF42');
  await page.getByLabel('Seed', { exact: true }).fill('TURF42');
  await expect(use(page)).toBeDisabled();
  await expect(use(page)).toBeEnabled({ timeout: 30_000 });
  expect(await info.innerText()).toBe(first);

  await use(page).click();
  await expect(page.locator('dialog.rnd')).toHaveCount(0);
  await expect(name).not.toHaveValue(before[0]!);
  await page.waitForTimeout(800);
  await expect(page.locator('details.issue-hole').filter({ hasText: 'Hole 1 ' }).locator('li.error')).toHaveCount(0);
  await page.screenshot({ path: OUT + '/ui-hole.png' });

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.waitForTimeout(300);
  expect([await name.inputValue(), await width.inputValue(), await height.inputValue()]).toEqual(before);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await page.waitForTimeout(300);
  await expect(name).not.toHaveValue(before[0]!);
  await page.getByText(/^Playtest/).first().click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: OUT + '/ui-play.png' });
  expect(errors).toEqual([]);
});

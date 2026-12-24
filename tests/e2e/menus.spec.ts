/**
 * File and Help menus: one at a time, and closed by a click elsewhere or Escape (reported by matijaerceg on
 * Reddit, Firefox on Windows). Also the close button of an untouched new course.
 */
import { test, expect } from '@playwright/test';
import { openEditor, haveRom } from './helpers';

test.skip(!haveRom, 'no ROM');

test('File and Help menus close on outside clicks, Escape and each other', async ({ page }) => {
  await openEditor(page);
  const file = page.locator('details.menu'), help = page.locator('details.menu-help');
  const fileBtn = file.locator('summary').first(), helpBtn = help.locator('summary').first();
  const expectOpen = async (f: boolean, h: boolean) => {
    await expect(file).toHaveJSProperty('open', f); await expect(help).toHaveJSProperty('open', h);
  };
  await fileBtn.click(); await expectOpen(true, false);
  await helpBtn.click(); await expectOpen(false, true);
  await fileBtn.click(); await expectOpen(true, false);
  await fileBtn.click(); await expectOpen(false, false);

  // the map, the tool panel and an empty part of the top bar
  for (const [at, x, y] of [['.map-host canvas', 700, 400], ['.toolbar', 3, 3], ['.topbar .brand', 3, 3]] as const) {
    await fileBtn.click(); await expectOpen(true, false);
    await page.locator(at).first().click({ position: { x, y } }); await expectOpen(false, false);
  }
  await helpBtn.click(); await page.keyboard.press('Escape'); await expectOpen(false, false);
  await expect(helpBtn).toBeFocused();

  // keyboard: moving on to the other menu closes the first; the check box inside keeps it open
  await fileBtn.focus(); await page.keyboard.press('Enter'); await expectOpen(true, false);
  await page.getByTestId('embed-assets').click(); await expectOpen(true, false);
  await helpBtn.focus(); await expectOpen(false, false);
  await page.keyboard.press('Enter'); await expectOpen(false, true);
  await page.keyboard.press('Escape');

  // items still work, and a long menu fits a small window
  await page.setViewportSize({ width: 1000, height: 480 });
  await fileBtn.click();
  const box = (await page.locator('details.menu .menu-items').boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(480);
  await page.getByRole('menuitem', { name: 'Course settings…' }).click();
  await expect(page.locator('dialog[open]')).toBeVisible(); await expectOpen(false, false);
});

test('an untouched new course has no close button that does nothing', async ({ page }) => {
  await openEditor(page);
  const close = page.locator('.tab .close');
  await expect(page.locator('.tab')).toHaveCount(1); await expect(close).toHaveCount(0);
  await page.getByRole('button', { name: 'New course tab' }).click();
  await expect(close).toHaveCount(2);
  await close.first().click();
  await expect(page.locator('.tab')).toHaveCount(1); await expect(close).toHaveCount(0);
});

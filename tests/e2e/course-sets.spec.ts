/**
 * Course sets in the real editor: open the ready-made set, export pre-filled for all four slots, save a set,
 * open the saved file again. Needs the user's ROM (NTM_ROM). Screenshots go to local/sets.
 */
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openEditor, haveRom } from './helpers';

test.skip(!haveRom, 'no ROM');
const OUT = 'local/sets'; mkdirSync(OUT, { recursive: true });
const NAMES = ['Snowman Valley', 'Trail of Lights', 'Summit Ridge', 'North Pole'];
const names = (page: Page) => page.evaluate('window.__ntm.courses.map(o => o.course.meta.name)');
async function fileMenu(page: Page, item: string) { await page.getByLabel('File menu').click(); await page.getByRole('menuitem', { name: item }).click(); }

test('course sets: ready-made set, export slots, save and reopen', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', e => errors.push(String(e)));
  await openEditor(page);
  await fileMenu(page, 'Ready-made course sets…');
  const card = page.locator('dialog.ready-made [data-set="Christmas"]');
  await expect(card.locator('canvas')).toHaveCount(4);
  await page.screenshot({ path: OUT + '/1-ready-made.png' });
  await card.getByRole('button', { name: 'Open all 4 courses' }).click();
  await expect.poll(() => names(page), { timeout: 30_000 }).toEqual(NAMES);
  // the shared pictures come from packs that are already installed: nothing is renamed
  expect(await page.evaluate('window.__ntm.courses[0].course.holes[0].theme')).toBe('pack:third-party-christmas/winter-valley');

  await page.getByRole('button', { name: 'Export ROM…' }).click();
  const exp = page.locator('dialog.export');
  for (const [i, slot] of ['USA', 'Germany', 'Japan', 'Australia'].entries())
    await expect(exp.getByLabel('Course for the ' + slot + ' slot').locator('option:checked')).toContainText(NAMES[i]!);
  await expect(exp.getByRole('button', { name: 'Build ROM set' })).toBeEnabled({ timeout: 60_000 });
  await page.screenshot({ path: OUT + '/2-export.png' });
  await exp.getByRole('button', { name: 'Build ROM set' }).click();
  await expect(exp.getByRole('heading', { name: 'Your ROM set is ready' })).toBeVisible({ timeout: 120_000 });
  await exp.getByRole('button', { name: 'Close' }).click();

  await fileMenu(page, 'Save course set…');
  const dlg = page.locator('dialog.save-set');
  await expect(dlg.getByTestId('set-name')).toHaveValue('Christmas');
  await dlg.getByLabel('Course for the Australia slot').selectOption('');
  await dlg.getByTestId('set-name').fill('Three of them');
  await page.screenshot({ path: OUT + '/3-save.png' });
  const dl = page.waitForEvent('download');
  await dlg.getByRole('button', { name: 'Save set' }).click();
  const file = await dl; expect(file.suggestedFilename()).toBe('Three-of-them.ntmset.xml');
  await file.saveAs(OUT + '/saved.ntmset.xml');
  await expect(dlg).toHaveCount(0);

  const ch = page.waitForEvent('filechooser');
  await fileMenu(page, 'Open course set…');
  await (await ch).setFiles(OUT + '/saved.ntmset.xml');
  await expect.poll(() => names(page), { timeout: 30_000 }).toEqual([...NAMES, ...NAMES.slice(0, 3)]);
  expect(errors).toEqual([]);
});

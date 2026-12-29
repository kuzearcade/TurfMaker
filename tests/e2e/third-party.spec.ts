/**
 * Third Party Content in the real editor: the window lists every item with author, licence and source,
 * a sky, an object and a hole template can be used, undo works. Needs the user's ROM (NTM_ROM).
 * Screenshots go to local/tp/<browser>.
 */
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openEditor, haveRom } from './helpers';

test.skip(!haveRom, 'no ROM');

test('third party content: credits, sky, object, template', async ({ page, browserName }) => {
  const dir = 'local/tp/' + browserName; mkdirSync(dir, { recursive: true });
  const errors: string[] = []; page.on('pageerror', e => errors.push(String(e)));
  await openEditor(page);
  await page.waitForFunction('window.__ntm.autotileReady', undefined, { timeout: 60_000 });
  const open = async () => { await page.getByLabel('File menu').click(); await page.getByRole('menuitem', { name: 'Third Party Content…' }).click(); };
  const dlg = page.locator('dialog.third-party');

  // the palette group is folded away at first, and opens and closes with its heading
  const fold = page.locator('.palette-group details.fold'), heading = fold.locator('summary');
  await expect(heading).toContainText('Third Party Content (');
  await expect(fold.locator('.swatch').first()).toBeHidden();
  await heading.click(); await expect(fold.locator('.swatch').first()).toBeVisible();
  await fold.locator('.swatch').first().click(); await expect(fold.locator('.swatch.on')).toBeVisible(); // stays open when the palette is drawn again
  await heading.click(); await expect(fold.locator('.swatch').first()).toBeHidden();

  await open();
  await expect(dlg.locator('.tp-sky')).toHaveCount(20);
  await expect(dlg.locator('.tp-object')).toHaveCount(76);
  await expect(dlg.locator('.tp-texture')).toHaveCount(5);
  await expect(dlg.locator('.tp-template')).toHaveCount(10);
  for (const card of await dlg.locator('.tp-sky, .tp-object, .tp-texture').all()) {
    await expect(card).toContainText('by ');
    await expect(card.getByRole('link', { name: 'CC0' })).toHaveAttribute('href', /creativecommons\.org\/publicdomain\/zero/);
    if (/by Turf Maker/.test(await card.innerText())) continue; // our own work has no source page
    await expect(card.getByRole('link', { name: 'source' })).toHaveAttribute('href', /^https:\/\//);
  }
  await page.screenshot({ path: dir + '/1-skies.png' });
  await dlg.locator('.tp-object').first().scrollIntoViewIfNeeded(); await page.screenshot({ path: dir + '/2-objects.png' });
  await dlg.locator('.tp-template').first().scrollIntoViewIfNeeded(); await page.waitForTimeout(500); await page.screenshot({ path: dir + '/3-templates.png' });

  const sky = 'pack:third-party-skies/alpine-valley';
  await dlg.locator('[data-ref="' + sky + '"]').getByRole('button', { name: 'All holes' }).click();
  expect(await page.evaluate('window.__ntm.course.holes.every(h => h.theme === "' + sky + '")')).toBe(true);

  await dlg.locator('[data-template="cape"]').getByRole('button').click();
  await expect(dlg).toBeHidden();
  expect(await page.evaluate('[window.__ntm.course.holes[0].name, window.__ntm.course.holes[0].par, window.__ntm.course.holes[0].theme]')).toEqual(['Cape', 4, sky]);
  await page.waitForTimeout(500);

  await open();
  await dlg.locator('[data-ref="pack:third-party-objects/joshua-tree"]').getByRole('button').click();
  await expect(dlg).toBeHidden();
  await expect(fold.locator('.swatch.on')).toBeVisible(); // choosing an object opens the group
  const box = (await page.locator('.map-host').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  expect(await page.evaluate('window.__ntm.course.holes[0].objects.some(o => o.asset === "pack:third-party-objects/joshua-tree")')).toBe(true);
  await page.waitForTimeout(500);
  await expect(page.locator('.right')).not.toContainText('non-decreasing');
  await page.screenshot({ path: dir + '/4-editor.png' });
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  await open();
  await dlg.locator('[data-ref="pack:third-party-christmas/cloud-sea"]').getByRole('button').click();
  await expect(dlg).toBeHidden();
  await expect(page.locator('.swatch.on[title="Sea of clouds"]')).toBeVisible();
  expect(await page.evaluate('window.__ntm.course.holes[0].name')).not.toBe('Cape');
  expect(errors).toEqual([]);
});

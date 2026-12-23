import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openEditor, haveRom } from './helpers';

test.skip(!haveRom, 'no ROM');

const SHOTS = 'local/a31';
mkdirSync(SHOTS, { recursive: true });
const shot = (page: Page, name: string, project: string) => page.screenshot({ path: SHOTS + '/' + project + '-' + name + '.png' });

const pop = (page: Page) => page.getByTestId('tutorial');
async function atStep(page: Page, n: number): Promise<void> {
  await expect(pop(page).locator('.tut-count')).toHaveText('Step ' + n + ' of 15', { timeout: 15_000 });
}
async function doItForMe(page: Page, n: number): Promise<void> {
  await atStep(page, n);
  await pop(page).getByTestId('tutorial-doit').click();
  await atStep(page, n + 1);
}
/** page coordinates of a cell centre of the current hole */
const cell = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => (window as unknown as { __ntm: { cellToClient(x: number, y: number): { x: number; y: number } } }).__ntm.cellToClient(x!, y!), [x, y]);
type Info = { tab: string; w: number; h: number; name: string; tee: { x: number; y: number }; pins: number; objects: number };
const info = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as { __ntm: { course: { meta: { name: string }; holes: { width: number; height: number; name: string; tee: { x: number; y: number }; pins: unknown[]; objects: unknown[] }[] } } }).__ntm;
  const h = s.course.holes[0]!;
  return { tab: s.course.meta.name, w: h.width, h: h.height, name: h.name, tee: h.tee, pins: h.pins.length, objects: h.objects.length };
}) as Promise<Info>;

test('tutorial: build the first hole (real steps + "Do it for me")', async ({ page }, ti) => {
  const P = ti.project.name;
  await openEditor(page);
  // first-run offer under the map
  const offer = page.locator('.tut-offer');
  await expect(offer).toBeVisible();
  await shot(page, '00-offer', P);
  await offer.getByRole('button', { name: 'Start tutorial' }).click();
  await expect(offer).toHaveCount(0);
  await expect(page.locator('.tab.on')).toContainText('Tutorial course');
  await atStep(page, 1);
  await expect(pop(page).getByRole('heading')).toBeFocused();
  await shot(page, '01-welcome', P);
  await pop(page).getByTestId('tutorial-next').click();

  // 2: real interaction, zoom with the wheel
  await atStep(page, 2);
  await shot(page, '02-navigate', P);
  const box = (await page.locator('[data-tut=map] canvas').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -240);
  await atStep(page, 3);

  // 3: real, resize with the inspector
  await shot(page, '03-size', P);
  const size = page.locator('[data-tut=size]');
  await size.getByLabel('Height (cells)').fill('112');
  await size.getByRole('button', { name: 'Resize' }).click();
  await atStep(page, 4);
  expect((await info(page)).h).toBe(112);

  // 4: Do it for me (rough)
  await shot(page, '04-rough', P);
  await doItForMe(page, 4);

  // 5: real, fairway with the rectangle tool
  await shot(page, '05-fairway', P);
  await page.locator('.swatch[data-surface="0"]').first().click();
  await page.locator('[data-tut=tool-rect]').click();
  const a = await cell(page, 11, 22), b = await cell(page, 20, 96);
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up();
  await atStep(page, 6);

  // 6, 7: Do it for me (green + slope, bunker + water)
  await shot(page, '06-green', P);
  await doItForMe(page, 6);
  await shot(page, '07-hazards', P);
  await doItForMe(page, 7);

  // 8: real, place the tee
  await shot(page, '08-tee', P);
  await page.locator('.swatch[data-special="tee"]').first().click();
  const t = await cell(page, 16, 103);
  await page.mouse.click(t.x, t.y);
  await atStep(page, 9);
  expect((await info(page)).tee.y).toBeGreaterThan(1500);

  // 9, 10: Do it for me (pins, trees)
  await shot(page, '09-pins', P);
  await doItForMe(page, 9);
  await shot(page, '10-trees', P);
  await doItForMe(page, 10);

  // 11: real, name the hole (no auto-advance while typing)
  await shot(page, '11-inspector', P);
  await page.locator('[data-tut=hole-name] input').fill('First hole');
  await expect(pop(page).getByTestId('tutorial-next')).toBeEnabled();
  await atStep(page, 11);
  await pop(page).getByTestId('tutorial-next').click();

  // 12: checks (fix with Do it for me if anything is left)
  await atStep(page, 12);
  await page.waitForTimeout(400);
  await shot(page, '12-checks', P);
  if (await pop(page).getByTestId('tutorial-doit').isVisible()) await pop(page).getByTestId('tutorial-doit').click();
  else await pop(page).getByTestId('tutorial-next').click();

  // 13: playtest via Do it for me
  await atStep(page, 13);
  await pop(page).getByTestId('tutorial-doit').click();
  await expect(page.locator('.play-host')).toBeVisible();
  await page.waitForTimeout(300);
  await shot(page, '13-playtest', P);
  await atStep(page, 14);
  await expect(page.locator('[data-tut=map]')).toBeVisible(); // back to Edit

  // 14: save (download) via Do it for me
  await shot(page, '14-save', P);
  const dl = page.waitForEvent('download');
  await pop(page).getByTestId('tutorial-doit').click();
  expect((await dl).suggestedFilename()).toMatch(/Tutorial.*\.ntmcourse\.xml$/i);
  await atStep(page, 15);
  await shot(page, '15-next', P);
  await pop(page).getByTestId('tutorial-next').click(); // Finish

  const done = page.locator('dialog.tut-exit');
  await expect(done).toContainText('Tutorial complete');
  await shot(page, '16-complete', P);
  await done.getByRole('button', { name: 'Keep it open' }).click();
  await expect(pop(page)).toHaveCount(0);

  // the result: a valid hole 1 on the Tutorial course, Checks panel clean for that hole
  const i = await info(page);
  expect(i).toMatchObject({ tab: 'Tutorial course', w: 32, h: 112, name: 'First hole' });
  expect(i.pins).toBeGreaterThanOrEqual(1);
  expect(i.objects).toBeGreaterThanOrEqual(3);
  await page.waitForTimeout(500);
  const groups = await page.locator('[data-tut=checks] details.issue-hole > summary').allTextContents();
  expect(groups.filter(g => g.startsWith('Hole 1 '))).toEqual([]);
  await page.locator('[data-tut=checks]').scrollIntoViewIfNeeded();
  await shot(page, '17-result', P);
});

test('tutorial: Help menu, narrow window, keyboard, exit and close, Welcome back', async ({ page }, ti) => {
  const P = ti.project.name;
  await openEditor(page);
  await page.locator('.tut-offer').getByRole('button', { name: "Don't show again" }).click();
  await expect(page.locator('.tut-offer')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('ntm.tutorial.offer'))).toBe('never');

  await page.setViewportSize({ width: 600, height: 900 });
  await page.getByLabel('Help menu').click();
  await page.getByRole('menuitem', { name: 'Tutorial: build your first hole' }).click();
  await atStep(page, 1);
  await expect(pop(page)).toHaveClass(/docked/);
  await shot(page, 'narrow-01', P);
  // keyboard: Right arrow = Next, Left arrow = Back
  await page.keyboard.press('ArrowRight');
  await atStep(page, 2);
  await page.keyboard.press('ArrowLeft');
  await atStep(page, 1);
  await page.keyboard.press('ArrowRight');
  await pop(page).getByRole('button', { name: 'Skip' }).click();
  await atStep(page, 3);
  await doItForMe(page, 3);
  await shot(page, 'narrow-04', P);
  // Escape asks; close the Tutorial course
  await pop(page).getByRole('heading').focus();
  await page.keyboard.press('Escape');
  const d = page.locator('dialog.tut-exit');
  await expect(d).toContainText('Leave the tutorial?');
  await shot(page, 'narrow-exit', P);
  await d.getByRole('button', { name: 'Close the Tutorial course' }).click();
  await expect(pop(page)).toHaveCount(0);
  await expect(page.locator('.tab', { hasText: 'Tutorial course' })).toHaveCount(0);

  // the '?' panel offers it too
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.getByLabel('Help menu').click();
  await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click();
  const help = page.locator('dialog', { hasText: 'Keyboard shortcuts' });
  await expect(help.getByRole('button', { name: 'Tutorial: build your first hole' })).toBeVisible();
  await help.getByRole('button', { name: 'Close' }).click();

  // Welcome back: an autosaved course exists after an edit; reload and the dialog offers the tutorial
  await page.locator('[data-tut=hole-name] input').fill('Autosave me');
  await page.waitForTimeout(2500);
  await openEditor(page);
  const wb = page.locator('dialog', { hasText: 'Welcome back' });
  await expect(wb).toBeVisible({ timeout: 15_000 });
  await shot(page, 'welcome-back', P);
  await wb.getByRole('button', { name: 'Start tutorial' }).click();
  await atStep(page, 1);
  await expect(page.locator('.tab.on')).toContainText('Tutorial course');
});

/** Full-screen scene pictures in the artwork panel: listed, chosen, previewed, saved, removed. Needs the user's ROM. */
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openEditor, haveRom } from './helpers';
import { encodePng } from '../../src/core/customassets/png-encode';
import { createImage } from '../../src/core/gfx/image';

test.skip(!haveRom, 'no ROM');
const SHOTS = 'local/scene-pictures';
mkdirSync(SHOTS, { recursive: true });

function art(w: number, h: number): Buffer {
  const i = createImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const hill = y > h * 0.55 + Math.sin(x / w * 9) * h * 0.12;
    i.data.set(hill ? [225 - 60 * y / h, 235 - 40 * y / h, 250, 255] : [30 + 120 * y / h, 50 + 90 * y / h, 120 + 60 * x / w, 255], (y * w + x) * 4);
  }
  return Buffer.from(encodePng(i));
}
const overrides = 'Object.keys(window.__ntm.course.artwork.overrides)';

test('scene pictures: listed with the originals, choose, save, remove', async ({ page }) => {
  test.setTimeout(180_000);
  await openEditor(page);
  await page.getByRole('button', { name: 'Course settings' }).click();
  await page.getByRole('button', { name: 'Course artwork…' }).last().click();
  const panel = page.locator('dialog.artwork');
  for (const name of ['Course intro picture', 'Clubhouse picture (before the round)', 'Picture between holes', 'Scorecard background']) await expect(panel.getByText(name, { exact: true })).toBeVisible({ timeout: 60_000 });
  const item = panel.locator('[data-key="scene/reaction"]');
  await expect(item).toContainText('the game\'s own picture');
  await page.screenshot({ path: SHOTS + '/panel-before.png' });
  await item.getByRole('button', { name: 'Choose picture…' }).click();
  const d = page.locator('dialog.thumbnail');
  await expect(d.getByRole('heading', { name: 'Picture between holes' })).toBeVisible();
  await expect(d.getByTestId('thumb-save')).toBeDisabled();
  const chooser = page.waitForEvent('filechooser');
  await d.getByTestId('thumb-choose').click();
  await (await chooser).setFiles({ name: 'hills.png', mimeType: 'image/png', buffer: art(900, 500) });
  const canvas = d.getByTestId('thumb-preview');
  await expect(canvas).toHaveJSProperty('width', 320); await expect(canvas).toHaveJSProperty('height', 224);
  const shown = () => canvas.evaluate(e => (e as HTMLCanvasElement).toDataURL());
  const first = await shown();
  await d.getByTestId('thumb-x').fill('1'); await expect.poll(shown).not.toBe(first);
  await page.screenshot({ path: SHOTS + '/dialog.png' });
  await d.getByTestId('thumb-save').click();
  await expect(d).toHaveCount(0);
  expect(await page.evaluate(overrides)).toEqual(['scene/reaction']);
  await expect(item).toContainText('your image', { timeout: 60_000 });
  await page.screenshot({ path: SHOTS + '/panel-after.png' });
  // the scorecard follows the course's own pictures unless the settings say otherwise
  const card = panel.locator('[data-key="scene/scorecard"]');
  await expect(card).toContainText('made from your picture between holes');
  await item.getByRole('button', { name: 'Reset' }).click();
  await expect(item).toContainText('the game\'s own picture', { timeout: 60_000 });
  expect(await page.evaluate(overrides)).toEqual([]);
  await expect(card).toContainText('the game\'s own picture');
});

test('scorecard background: choice in the course settings', async ({ page }) => {
  await openEditor(page);
  await page.getByRole('button', { name: 'Course settings' }).click();
  const choice = page.getByLabel('Scorecard background'), value = 'window.__ntm.course.themes?.scorecard';
  await expect(choice).toHaveValue('');
  await choice.selectOption('slot'); expect(await page.evaluate(value)).toBe('slot');
  await choice.selectOption('2'); expect(await page.evaluate(value)).toBe(2);
  await choice.selectOption(''); expect(await page.evaluate(value)).toBeUndefined();
  await page.screenshot({ path: SHOTS + '/scorecard-setting.png' });
});

/** Course thumbnail dialog: choose, frame, save, undo, course XML, drop, refuse, remove. Needs the user's ROM. */
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { openEditor, haveRom } from './helpers';
import { encodePng } from '../../src/core/customassets/png-encode';
import { createImage } from '../../src/core/gfx/image';
import { courseFromXml } from '../../src/core/xml/course-xml';

test.skip(!haveRom, 'no ROM');
const SHOTS = 'local/thumb';
mkdirSync(SHOTS, { recursive: true });

function art(w: number, h: number): Buffer {
  const i = createImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sun = (x - w * 0.7) ** 2 + (y - h * 0.35) ** 2 < (h * 0.2) ** 2;
    i.data.set(sun ? [255, 240, 120, 255] : [Math.round(255 * x / w), 60, Math.round(255 * y / h), 255], (y * w + x) * 4);
  }
  return Buffer.from(encodePng(i));
}
const overrides = 'Object.keys(window.__ntm.course.artwork.overrides)';

test('course thumbnail: choose, frame, save, undo, share, remove', async ({ page }) => {
  test.setTimeout(180_000);
  const offsite: string[] = [];
  page.on('request', r => { if (!/^(http:\/\/127\.0\.0\.1|blob:|data:)/.test(r.url())) offsite.push(r.url()); });
  await openEditor(page);
  await page.getByRole('button', { name: 'Course settings' }).click();
  await page.getByTestId('settings-thumbnail').click();
  const d = page.locator('dialog.thumbnail');
  await expect(d.getByTestId('thumb-save')).toBeDisabled(); await expect(d.getByTestId('thumb-remove')).toBeDisabled();
  // not a picture
  let chooser = page.waitForEvent('filechooser');
  await d.getByTestId('thumb-choose').click();
  await (await chooser).setFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') });
  await expect(d.getByTestId('thumb-error')).not.toBeEmpty();
  chooser = page.waitForEvent('filechooser');
  await d.getByTestId('thumb-choose').click();
  await (await chooser).setFiles({ name: 'wide.png', mimeType: 'image/png', buffer: art(1600, 400) });
  await expect(d.getByTestId('thumb-preview')).toBeVisible(); await expect(d.getByTestId('thumb-error')).toBeEmpty();
  const shown = () => d.getByTestId('thumb-preview').evaluate(e => (e as HTMLCanvasElement).toDataURL());
  const crop = await shown();
  await d.getByTestId('thumb-x').fill('1'); const right = await shown(); expect(right).not.toBe(crop);
  await page.screenshot({ path: SHOTS + '/dialog-crop.png' });
  await d.getByTestId('thumb-mode').selectOption('fit'); expect(await shown()).not.toBe(right);
  await expect(d.getByTestId('thumb-zoom')).toBeDisabled();
  await d.getByTestId('thumb-dither').selectOption('floyd-steinberg');
  await d.getByTestId('thumb-save').click();
  await expect(d).toHaveCount(0);
  expect(await page.evaluate(overrides)).toEqual(['card/photo']);
  await page.getByRole('button', { name: 'Done' }).click();
  // undo and redo
  await page.keyboard.press('Control+z'); expect(await page.evaluate(overrides)).toEqual([]);
  await page.keyboard.press('Control+y'); expect(await page.evaluate(overrides)).toEqual(['card/photo']);
  // saved in the course file
  const dl = page.waitForEvent('download'); await page.keyboard.press('Control+s');
  const saved = courseFromXml(readFileSync((await (await dl).path())!, 'utf8'));
  expect(saved.artwork.overrides['card/photo']).toMatch(/^user:art-card-photo-/); expect(saved.embeddedAssets.length).toBe(1);
  // reopen: the thumbnail in use is shown; drop another picture; then remove
  await page.locator('details.menu summary').click();
  await page.getByRole('menuitem', { name: /Course thumbnail/ }).click();
  await expect(d.getByTestId('thumb-preview')).toBeVisible();
  const before = await shown();
  const dt = await page.evaluateHandle(b => { const t = new DataTransfer(); t.items.add(new File([Uint8Array.from(atob(b), ch => ch.charCodeAt(0))], 'b.png', { type: 'image/png' })); return t; }, art(90, 300).toString('base64'));
  await d.getByTestId('thumb-drop').dispatchEvent('drop', { dataTransfer: dt });
  await expect.poll(shown).not.toBe(before);
  await page.screenshot({ path: SHOTS + '/dialog-reopen.png' });
  await d.getByTestId('thumb-remove').click();
  expect(await page.evaluate(overrides)).toEqual([]);
  expect(await page.evaluate('window.__ntm.course.embeddedAssets.length')).toBe(0);
  expect(offsite).toEqual([]);
});

/**
 * Ground colours of a theme (snow, desert, dry grass) on the editor's own map: map canvas, minimap and
 * hole thumbnails follow the hole's theme, undo / redo, hole switches, theme edits and the view option.
 * Needs the user's ROM (NTM_ROM). Screenshots go to local/ground/<browser>.
 */
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openEditor, importHole, haveRom } from './helpers';

test.skip(!haveRom, 'no ROM');

type Look = 'grass' | 'snow' | 'desert' | 'other';
/** What the middle of a canvas looks like: share of green, snow-blue/white and sandy pixels. */
async function look(page: Page, selector: string, n = 0): Promise<Look> {
  return page.evaluate(({ selector, n }) => {
    const c = document.querySelectorAll<HTMLCanvasElement>(selector)[n]!;
    const w = c.width, h = c.height, d = c.getContext('2d')!.getImageData(Math.floor(w * 0.3), Math.floor(h * 0.2), Math.max(1, Math.floor(w * 0.4)), Math.max(1, Math.floor(h * 0.6))).data;
    let grass = 0, snow = 0, desert = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i]!, g = d[i + 1]!, b = d[i + 2]!;
      if (g > r + 15 && g > b + 15) grass++; else if (b > r + 15 && b >= g && r > 40) snow++; else if (r > g + 15 && g > b) desert++;
    }
    const top = Math.max(grass, snow, desert);
    return top < d.length / 4 * 0.2 ? 'other' : top === grass ? 'grass' : top === snow ? 'snow' : 'desert';
  }, { selector, n });
}
const MAP = '.map-host canvas', MINI = 'canvas.minimap', THUMB = '.strip .hole-card canvas';
async function expectAll(page: Page, want: Look, hole = 0): Promise<void> {
  for (const [s, n] of [[MAP, 0], [MINI, 0], [THUMB, hole]] as const) await expect.poll(() => look(page, s, n), { message: s + ' shows ' + want }).toBe(want);
}

test('the map, minimap and thumbnails show the ground of the hole theme', async ({ page, browserName }) => {
  const dir = 'local/ground/' + browserName; mkdirSync(dir, { recursive: true });
  const errors: string[] = []; page.on('pageerror', e => errors.push(String(e)));
  await openEditor(page);
  await page.waitForFunction('window.__ntm.autotileReady', undefined, { timeout: 60_000 });
  await importHole(page, /USA — hole 1 /);
  const themeSel = page.locator('.right select').filter({ has: page.locator('option[value="pack:third-party-skies/snowy-field"]') });
  const toggle = page.getByTestId('ground-colours');
  await expectAll(page, 'grass');
  await expect(toggle).toBeHidden();

  // the theme list, undo and redo
  await themeSel.selectOption('pack:third-party-skies/snowy-field');
  await expectAll(page, 'snow');
  await expect(toggle).toBeVisible();
  expect(await look(page, THUMB, 1)).toBe('grass');
  await page.screenshot({ path: dir + '/1-snow.png' });
  await page.getByRole('button', { name: 'Undo' }).click(); await expectAll(page, 'grass');
  await page.getByRole('button', { name: 'Redo' }).click(); await expectAll(page, 'snow');

  // painting and panning on snow: new cells are snow too, frames stay smooth
  const box = (await page.locator(MAP).boundingBox())!, cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.locator('button.swatch[title="Rough"]').first().click();
  await page.getByRole('button', { name: 'Paint terrain' }).click();
  const frames = page.evaluate(() => new Promise<number[]>(res => {
    const t: number[] = []; let last = performance.now();
    const tick = (now: number) => { t.push(now - last); last = now; if (t.length < 90) requestAnimationFrame(tick); else res(t.sort((a, b) => a - b)); };
    requestAnimationFrame(tick);
  }));
  await page.mouse.move(cx - 60, cy); await page.mouse.down();
  for (let i = 0; i < 40; i++) await page.mouse.move(cx - 60 + i * 3, cy + i * 2);
  await page.mouse.up();
  const t = await frames;
  console.log('paint on snow frame times (ms)', JSON.stringify({ median: t[45], p95: t[85] }));
  expect(t[45]!).toBeLessThan(40);
  await expectAll(page, 'snow');

  // another hole keeps its own ground
  await page.locator('.strip .hole-card').nth(1).click(); await expectAll(page, 'grass', 1);
  await expect(toggle).toBeHidden();
  await themeSel.selectOption('pack:third-party-skies/red-desert'); await expectAll(page, 'desert', 1);
  await page.screenshot({ path: dir + '/2-desert.png' });
  await page.locator('.strip .hole-card').nth(0).click(); await expectAll(page, 'snow');

  // view option: normal green, for every hole
  await toggle.uncheck(); await expectAll(page, 'grass');
  await expect.poll(() => look(page, THUMB, 1)).toBe('grass');
  await toggle.check(); await expectAll(page, 'snow');
  await expect.poll(() => look(page, THUMB, 1)).toBe('desert');

  // editing a theme's ground repaints the holes that use it, also those not on screen
  await page.getByTestId('open-themes').click();
  const mgr = page.locator('dialog[aria-label="Theme manager"]');
  await mgr.getByTestId('theme-new').click();
  let ed = page.locator('dialog[aria-label="New theme"]');
  await ed.getByTestId('theme-sample-sunset').click();
  await ed.getByTestId('theme-name').fill('Ground test');
  await ed.getByTestId('theme-ground').selectOption('desert');
  await ed.getByTestId('theme-save').click();
  const row = mgr.locator('.theme-row[data-theme="user:ground-test"]');
  await row.getByTestId('theme-apply-course').click();
  await expectAll(page, 'desert');
  await row.getByTestId('theme-edit').click();
  ed = page.locator('dialog[aria-label^="Edit theme"]');
  await ed.getByTestId('theme-ground').selectOption('snow');
  await ed.getByTestId('theme-save').click();
  await expectAll(page, 'snow');
  await expect.poll(() => look(page, THUMB, 1)).toBe('snow');
  await page.keyboard.press('Escape');

  // the overhead map of the playtest
  if (await mgr.isVisible()) await mgr.getByRole('button', { name: 'Close' }).first().click();
  await page.getByRole('tab', { name: /Playtest/ }).click();
  await expect.poll(() => look(page, '.ntm-pv canvas', 0), { timeout: 30_000 }).toBe('snow');
  await page.waitForTimeout(500);
  await page.screenshot({ path: dir + '/3-playtest.png' });
  expect(errors).toEqual([]);
});

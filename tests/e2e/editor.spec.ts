import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { openEditor, shot, haveRom, importHole, withStore, SHOTS } from './helpers';

test.skip(!haveRom, 'no ROM');

const hole = (p: Page) => withStore<{ w: number; h: number; objects: number; sum: number; tee: { x: number; y: number } }>(p,
  '(() => { const s = window.__ntm; const h = s.course.holes[s.holeIndex]; let sum = 0; for (const v of h.terrain) sum = (sum + v * 31) % 1000003; return { w: h.width, h: h.height, objects: h.objects.length, sum, tee: h.tee }; })()');

async function mapBox(page: Page) {
  const box = await page.locator('.centre canvas').first().boundingBox();
  if (!box) throw new Error('no map canvas');
  return box;
}

test('palette shows real thumbnails for every course filter', async ({ page }) => {
  await openEditor(page);
  for (const f of ['All', 'USA', 'Germany', 'Japan', 'Australia']) {
    await page.locator('.filters').getByRole('tab', { name: f, exact: true }).or(page.locator('.filters button', { hasText: new RegExp('^' + f + '$') })).first().click();
    await page.waitForTimeout(300);
    await shot(page, 'palette-' + f.toLowerCase());
  }
  // terrain pieces are grouped by family; opening one shows its swatches
  const fam = page.locator('details.family').filter({ hasText: /Bunker shapes/ }).first();
  await fam.locator('summary').click();
  await expect(fam.locator('button.swatch').first()).toBeVisible();
  await shot(page, 'palette-family-open');
});

test('import an original hole from each course', async ({ page }) => {
  await openEditor(page);
  const courses: [string, number][] = [['USA', 1], ['Germany', 2], ['Japan', 3], ['Australia', 4]];
  for (const [name, n] of courses) {
    await page.locator('.strip button').nth(n - 1).click();
    await importHole(page, new RegExp(name + ' — hole ' + (n === 4 ? 8 : n) + ' '));
    const info = await hole(page);
    expect(info.w).toBeGreaterThan(30);
    expect(info.h).toBeGreaterThan(50);
    await shot(page, 'import-' + name.toLowerCase());
  }
});

test('pan, zoom, paint, place a tree, undo and redo', async ({ page }) => {
  await openEditor(page);
  await importHole(page, /USA — hole 1 /);
  const box = await mapBox(page);
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  // zoom in with the wheel, then pan with right drag
  await page.mouse.move(cx, cy);
  for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, -200); await page.waitForTimeout(50); }
  // frame timing while panning
  const frameMs = await page.evaluate(async () => {
    const times: number[] = []; let last = performance.now();
    await new Promise<void>(res => { let n = 0; const tick = (t: number) => { times.push(t - last); last = t; if (++n < 60) requestAnimationFrame(tick); else res(); }; requestAnimationFrame(tick); });
    return times;
  }).then(async base => {
    const p = page.evaluate(async () => {
      const times: number[] = []; let last = performance.now();
      await new Promise<void>(res => { let n = 0; const tick = (t: number) => { times.push(t - last); last = t; if (++n < 90) requestAnimationFrame(tick); else res(); }; requestAnimationFrame(tick); });
      return times;
    });
    await page.mouse.move(cx, cy); await page.mouse.down({ button: 'right' });
    for (let i = 0; i < 40; i++) await page.mouse.move(cx + i * 6, cy + i * 9);
    await page.mouse.up({ button: 'right' });
    const t = await p; t.sort((a, b) => a - b);
    return { median: t[Math.floor(t.length / 2)], p95: t[Math.floor(t.length * 0.95)], baseMedian: base.sort((a, b) => a - b)[30] };
  });
  console.log('pan frame times (ms)', JSON.stringify(frameMs));
  await shot(page, 'zoomed-panned');

  const before = await hole(page);
  // paint fairway
  await page.locator('button.swatch[title="Fairway"]').first().click();
  await page.getByRole('button', { name: 'Paint terrain' }).click();
  await page.mouse.move(cx - 40, cy); await page.mouse.down();
  for (let i = 0; i < 10; i++) await page.mouse.move(cx - 40 + i * 8, cy + i * 2);
  await page.mouse.up();
  const painted = await hole(page);
  expect(painted.sum).not.toBe(before.sum);
  // place an object (first object brush is selected by default; pick a tree if listed)
  const tree = page.locator('button.swatch').filter({ hasText: /tree|palm|conifer/i }).first();
  if (await tree.count()) await tree.click();
  await page.getByRole('button', { name: 'Place object' }).click();
  await page.mouse.click(cx + 30, cy - 30);
  const placed = await hole(page);
  expect(placed.objects).toBe(painted.objects + 1);
  await shot(page, 'painted-and-tree');
  // undo twice, redo twice
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  expect((await hole(page)).sum).toBe(before.sum);
  expect((await hole(page)).objects).toBe(before.objects);
  await page.getByRole('button', { name: 'Redo' }).click();
  await page.getByRole('button', { name: 'Redo' }).click();
  const redone = await hole(page);
  expect(redone.sum).toBe(placed.sum); expect(redone.objects).toBe(placed.objects);
});

test('save course XML, re-open it, autosave and restore after reload', async ({ page }) => {
  await openEditor(page);
  await importHole(page, /Japan — hole 3 /);
  const orig = await hole(page);
  await page.locator('summary', { hasText: 'File' }).click();
  const dl = page.waitForEvent('download');
  await page.getByText('Save course XML').click();
  const d = await dl;
  const path = SHOTS + '/saved.ntmcourse.xml';
  await d.saveAs(path);
  const xml = readFileSync(path, 'utf8');
  expect(xml).toContain('<course');
  expect(xml.length).toBeGreaterThan(1000);
  // open it again in a new tab via the file picker
  await page.locator('summary', { hasText: 'File' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByText(/^Open course XML/).first().click();
  await (await chooser).setFiles(path);
  await page.waitForTimeout(500);
  const tabs = await page.locator('.tabs [role=tab], .tabs .tab').count();
  expect(tabs).toBeGreaterThanOrEqual(2);
  await page.locator('.strip button').nth(0).click();
  const reopened = await hole(page);
  expect(reopened.sum).toBe(orig.sum);
  // wait for autosave, reload, expect a restore offer (ROM remembered? no: go through the gate again)
  await page.waitForTimeout(2500);
  await page.reload();
  await openEditor(page, '/?e2e');
  await expect(page.locator('dialog')).toBeVisible({ timeout: 10_000 });
  await shot(page, 'welcome-back');
});

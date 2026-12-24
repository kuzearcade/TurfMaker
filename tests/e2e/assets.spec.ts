import { test, expect, type Page } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { encodePng } from '../../src/core/customassets/png-encode';
import { createImage } from '../../src/core/gfx/image';

const OUT = 'local/a20';
mkdirSync(OUT, { recursive: true });
let server: ViteDevServer;
let base = '';

/** Original procedural art: a little mushroom-shaped sign, 3 colours on transparent. */
function artPng(): Buffer {
  const w = 40, h = 48, img = createImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    const cap = y < 20 && (x - 20) ** 2 / 400 + (y - 20) ** 2 / 300 < 1;
    const stem = y >= 18 && x >= 16 && x < 24;
    if (!cap && !stem) continue;
    const c = cap ? ((x >> 2) + (y >> 2)) % 2 ? [220, 40, 50] : [250, 240, 230] : [150, 110, 70];
    img.data[o] = c[0]!; img.data[o + 1] = c[1]!; img.data[o + 2] = c[2]!; img.data[o + 3] = 255;
  }
  return Buffer.from(encodePng(img));
}

test.beforeAll(async () => {
  server = await createServer({ root: process.cwd(), logLevel: 'error', server: { port: 5191, strictPort: false, host: '127.0.0.1', watch: { ignored: ['**/local/**', '**/node_modules/**', '**/dist/**'] } } });
  await server.listen();
  const addr = server.httpServer!.address();
  base = 'http://127.0.0.1:' + (typeof addr === 'object' && addr ? addr.port : 5191);
});
test.afterAll(async () => { await server?.close(); });

async function openLab(page: Page) {
  await page.goto(base + '/tests/e2e/assets-lab.html');
  await expect(page.locator('body[data-ready="1"]')).toBeAttached({ timeout: 30_000 });
}

test('create an asset, export a pack, re-import it in a fresh profile', async ({ browser }) => {
  const ctxA = await browser.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 950 } });
  const page = await ctxA.newPage();
  await openLab(page);
  await page.getByRole('button', { name: 'New object…' }).click();
  const dlg = page.locator('dialog[aria-label="Asset editor"]');
  await expect(dlg).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await dlg.getByRole('button', { name: 'Import picture…' }).click();
  await (await chooser).setFiles({ name: 'mushroom-sign.png', mimeType: 'image/png', buffer: artPng() });
  await expect(dlg.getByLabel('Name')).toHaveValue('mushroom-sign');
  await dlg.getByLabel('Name').fill('Mushroom sign');
  await dlg.getByLabel('Author').fill('e2e');
  await dlg.getByLabel('Behaviour').selectOption('obstacle-4');
  await expect(dlg.locator('.budget')).toContainText('Overhead view');
  await page.screenshot({ path: OUT + '/editor-dialog.png' });
  await dlg.getByRole('button', { name: 'Save asset' }).click();
  await expect(dlg).toBeHidden();
  const row = page.locator('tr[data-asset="mushroom-sign"]');
  await expect(row).toBeVisible();
  await expect(row).toContainText('CC0-1.0');

  // export selected as a pack
  await row.getByRole('checkbox').check();
  page.once('dialog', d => d.accept('E2E garden'));
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export selected as pack…' }).click();
  const file = OUT + '/e2e-garden.ntmassets.xml';
  await (await dl).saveAs(file);
  const xml = readFileSync(file, 'utf8');
  expect(xml).toContain('<assetPack');
  expect(xml).toContain('name="Mushroom sign"');
  await page.screenshot({ path: OUT + '/library-panel.png' });
  // reload: the asset persisted in IndexedDB
  await page.reload(); await openLab(page);
  await expect(page.locator('tr[data-asset="mushroom-sign"]')).toBeVisible();
  await ctxA.close();

  // fresh profile: add as pack, then copy into my assets
  const ctxB = await browser.newContext({ viewport: { width: 1400, height: 950 } });
  const p2 = await ctxB.newPage();
  await openLab(p2);
  await expect(p2.locator('tr[data-asset]')).toHaveCount(0);
  const ch2 = p2.waitForEvent('filechooser');
  await p2.getByRole('button', { name: 'Add pack…' }).click();
  await (await ch2).setFiles(file);
  const packRow = p2.locator('tr[data-pack="e2e-garden"]');
  await expect(packRow).toBeVisible();
  await expect(packRow).toContainText('unsigned');
  await packRow.getByRole('button', { name: 'Copy to my assets' }).click();
  await expect(p2.locator('tr[data-asset="mushroom-sign"]')).toBeVisible();
  const refs = await p2.evaluate(() => (window as unknown as { __lib: { enabledAssets(): { ref: string }[] } }).__lib.enabledAssets().map(r => r.ref));
  // the Third Party Content packs that ship with the editor are always there too
  expect(refs.filter(r => !r.startsWith('pack:third-party-'))).toEqual(['user:mushroom-sign', 'pack:e2e-garden/mushroom-sign']);
  // importing the same file into My assets again is a no-op (same hash)
  const ch3 = p2.waitForEvent('filechooser');
  await p2.getByRole('button', { name: 'Import assets…' }).click();
  await (await ch3).setFiles(file);
  await expect(p2.locator('.status')).toContainText('already present');
  await p2.screenshot({ path: OUT + '/fresh-profile.png' });
  writeFileSync(OUT + '/refs.json', JSON.stringify(refs));
  await ctxB.close();
});

test('terrain texture: sheet with guide grid becomes fill + edge pieces', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 } });
  const page = await ctx.newPage();
  await openLab(page);
  // 3x3 sheet of 16x16 cells (fill + edges + corners), original procedural "clover" texture
  const w = 48, h = 48, img = createImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, cx = Math.floor(x / 16), cy = Math.floor(y / 16);
    const edge = (cx !== 1 || cy !== 1) && ((cx === 0 && x % 16 < 4) || (cx === 2 && x % 16 > 11) || (cy === 0 && y % 16 < 4) || (cy === 2 && y % 16 > 11));
    const c = edge ? [40, 90, 30] : ((x * 7 + y * 3) % 5 === 0 ? [120, 200, 80] : [70, 150, 50]);
    img.data[o] = c[0]!; img.data[o + 1] = c[1]!; img.data[o + 2] = c[2]!; img.data[o + 3] = 255;
  }
  await page.getByRole('button', { name: 'New terrain texture…' }).click();
  const dlg = page.locator('dialog[aria-label="Asset editor"]');
  const chooser = page.waitForEvent('filechooser');
  await dlg.getByRole('button', { name: 'Import picture…' }).click();
  await (await chooser).setFiles({ name: 'clover.png', mimeType: 'image/png', buffer: Buffer.from(encodePng(img)) });
  await dlg.getByLabel('Plays like').selectOption('0');
  await expect(dlg.getByLabel('Behaviour')).toBeHidden();
  await expect(dlg.getByLabel('Texture layout')).toHaveValue('sheet');
  await expect(dlg.locator('.budget')).toContainText('8 edge pieces');
  await page.screenshot({ path: OUT + '/terrain-dialog.png' });
  await dlg.getByRole('button', { name: 'Save asset' }).click();
  await expect(page.locator('tr[data-asset="clover"]')).toContainText('Terrain');
  const pieces = await page.evaluate(() => (window as unknown as { __lib: { asset(id: string): { asset: { pieces: Record<string, number>; behaviour: unknown } } } }).__lib.asset('clover').asset);
  expect(Object.keys(pieces.pieces).sort()).toEqual(['corner-ne', 'corner-nw', 'corner-se', 'corner-sw', 'edge-e', 'edge-n', 'edge-s', 'edge-w', 'fill']);
  expect(pieces.behaviour).toEqual({ kind: 'surface', surface: 0 });
  await ctx.close();
});

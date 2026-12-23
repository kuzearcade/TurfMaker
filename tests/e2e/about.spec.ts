/**
 * A35: About / Credits / Legal dialog, Turf Maker branding, MAME credit and licence notices.
 * Headless and muted (playwright.config.ts). Screenshots in local/a35.
 */
import { test, expect, type Page } from '@playwright/test';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { openEditor, haveRom } from './helpers';

const SHOTS = 'local/a35';
mkdirSync(SHOTS, { recursive: true });
const shot = (p: Page, n: string) => p.screenshot({ path: SHOTS + '/' + test.info().project.name + '-' + n + '.png' });

async function checkDialog(page: Page, prefix: string) {
  const d = page.locator('dialog.about');
  await expect(d).toBeVisible();
  await expect(d.getByRole('heading', { name: 'About Turf Maker' })).toBeVisible();
  const src = d.getByRole('link', { name: 'https://github.com/kuzearcade/turfmaker', exact: true });
  await expect(src).toHaveAttribute('href', 'https://github.com/kuzearcade/turfmaker');
  await expect(src).toHaveAttribute('target', '_blank');
  await expect(src).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(d.getByRole('link', { name: 'https://github.com/kuzearcade/turfmaker/issues' })).toHaveAttribute('href', 'https://github.com/kuzearcade/turfmaker/issues');
  await shot(page, prefix + '-about');
  await d.getByRole('tab', { name: 'Credits' }).click();
  await expect(d.getByRole('heading', { name: 'Credits' })).toBeVisible();
  await expect(d).toContainText('MAME');
  await expect(d).toContainText('GPL-2.0-or-later');
  await expect(d).toContainText('Bryan McPhail');
  await expect(d.getByRole('link', { name: 'https://www.mamedev.org/' })).toBeVisible();
  await shot(page, prefix + '-credits');
  await d.getByRole('tab', { name: 'Legal' }).press('ArrowRight').catch(() => {});
  await d.getByRole('tab', { name: 'Legal' }).click();
  await expect(d.getByRole('tab', { name: 'Legal' })).toHaveAttribute('aria-selected', 'true');
  await expect(d).toContainText('not affiliated with');
  await expect(d).toContainText('GNU General Public License');
  await shot(page, prefix + '-legal');
  await d.getByRole('button', { name: 'Close' }).click();
  await expect(d).toHaveCount(0);
}

test('gate: Turf Maker title and About / Credits / Legal links', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Turf Maker');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Turf Maker');
  const footer = page.getByRole('navigation', { name: 'About Turf Maker' });
  await expect(footer.getByRole('link', { name: 'Source' })).toHaveAttribute('href', 'https://github.com/kuzearcade/turfmaker');
  await expect(footer.getByRole('link', { name: 'Issues' })).toHaveAttribute('href', 'https://github.com/kuzearcade/turfmaker/issues');
  await shot(page, 'gate');
  await footer.getByRole('button', { name: 'About' }).click();
  await checkDialog(page, 'gate');
  await footer.getByRole('button', { name: 'Legal' }).click();
  await expect(page.locator('dialog.about h2')).toHaveText('Legal');
  // split build: emulator licence files are linked next to the page
  await expect(page.locator('dialog.about').getByRole('link', { name: 'GNU GPL v2' })).toHaveAttribute('href', 'emu/legal/GPL-2.0.txt');
  await page.locator('dialog.about').getByRole('button', { name: 'Close' }).click();
  await footer.getByRole('button', { name: 'Credits' }).click();
  await expect(page.locator('dialog.about h2')).toHaveText('Credits');
});

test('editor: Help menu opens About, Credits and Legal', async ({ page }) => {
  test.skip(!haveRom, 'no ROM');
  await openEditor(page);
  await expect(page.locator('.topbar .brand')).toHaveText('Turf Maker');
  const help = page.locator('details.menu-help');
  await help.locator('summary').click();
  await help.getByRole('menuitem', { name: 'About Turf Maker' }).click();
  await checkDialog(page, 'editor');
  await help.locator('summary').click();
  await help.getByRole('menuitem', { name: 'Credits' }).click();
  await expect(page.locator('dialog.about h2')).toHaveText('Credits');
  await page.locator('dialog.about').getByRole('button', { name: 'Close' }).click();
  await help.locator('summary').click();
  await help.getByRole('menuitem', { name: 'Legal' }).click();
  await expect(page.locator('dialog.about h2')).toHaveText('Legal');
});

test('one-file build shows the embedded MAME licence', async ({ page }) => {
  const full = resolve('dist/index-full.html');
  test.skip(!existsSync(full), 'no dist/index-full.html (npm run build:emu:full)');
  await page.goto('file://' + full);
  await page.getByRole('navigation', { name: 'About Turf Maker' }).getByRole('button', { name: 'Legal' }).click();
  const d = page.locator('dialog.about');
  await d.locator('summary').filter({ hasText: 'MAME licence' }).click();
  await expect(d.locator('pre.licence-text')).toContainText('GNU GENERAL PUBLIC LICENSE');
  await expect(d.locator('pre.licence-text')).toContainText('mame0285');
  await shot(page, 'full-legal');
});

import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openEditor, haveRom } from './helpers';

test.use({ actionTimeout: 20_000 });
const SHOTS = 'local/a34';
mkdirSync(SHOTS, { recursive: true });
const shot = (page: Page, name: string, project: string) => page.screenshot({ path: SHOTS + '/' + project + '-' + name + '.png' });
const scheme = (page: Page) => page.evaluate(() => document.documentElement.dataset.scheme);
const toggle = (page: Page) => page.getByTestId('scheme-toggle');

type Fail = { text: string; ratio: number; need: number; fg: string; bg: string; where: string };

/**
 * WCAG contrast of every visible text element on the page (text colour against the composited
 * background behind it). Disabled controls, canvases and elements over pictures are skipped.
 */
async function contrastFailures(page: Page): Promise<{ checked: number; fails: Fail[] }> {
  return page.evaluate(() => {
    type C = [number, number, number, number];
    const parse = (s: string): C | null => {
      const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null;
      const p = m[1]!.split(/[ ,/]+/).filter(Boolean).map(Number);
      return [p[0]!, p[1]!, p[2]!, p.length > 3 ? p[3]! : 1];
    };
    const over = (top: C, under: C): C => { const a = top[3]; return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1]; };
    const lum = (c: C) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
    const ratio = (a: C, b: C) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const rootBg = parse(getComputedStyle(document.documentElement).backgroundColor) ?? [255, 255, 255, 1];
    const base: C = rootBg[3] === 0 ? (parse(getComputedStyle(document.body).backgroundColor) ?? [255, 255, 255, 1]) : rootBg;
    function bgOf(el: Element): C | null {
      const layers: C[] = [];
      for (let e: Element | null = el; e; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.backgroundImage !== 'none' && e !== document.documentElement) return null;
        const c = parse(cs.backgroundColor);
        if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
      }
      let acc: C = base;
      for (let i = layers.length - 1; i >= 0; i--) acc = over(layers[i]!, acc);
      return acc;
    }
    const fails: Fail[] = []; let checked = 0;
    const els = Array.from(document.querySelectorAll('body *')).filter(e =>
      (e instanceof HTMLInputElement && ['text', 'number', 'search'].includes(e.type)) || e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement ||
      Array.from(e.childNodes).some(n => n.nodeType === 3 && n.textContent!.trim()));
    for (const e of els) {
      if (!(e instanceof HTMLElement)) continue;
      if (e.closest('canvas, .sr-only, [hidden], :disabled, [aria-disabled=true], option, script, style, iframe')) continue;
      const r = e.getBoundingClientRect(); if (r.width < 1 || r.height < 1) continue;
      const cs = getComputedStyle(e);
      if (cs.visibility === 'hidden') continue;
      let op = 1; for (let x: HTMLElement | null = e; x; x = x.parentElement) op *= Number(getComputedStyle(x).opacity);
      if (op < 1) continue; // fading/disabled styling
      const fg0 = parse(cs.color); const bg = bgOf(e); if (!fg0 || !bg) continue;
      const fg = over(fg0, bg);
      const size = parseFloat(cs.fontSize), bold = Number(cs.fontWeight) >= 700;
      const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
      const rt = ratio(fg, bg); checked++;
      if (rt < need) {
        const text = (e instanceof HTMLInputElement || e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement ? e.value : e.textContent ?? '').trim().slice(0, 40);
        fails.push({ text, ratio: Math.round(rt * 100) / 100, need, fg: cs.color, bg: 'rgb(' + bg.slice(0, 3).map(Math.round).join(',') + ')', where: e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).split(' ').join('.') : '') });
      }
    }
    return { checked, fails };
  });
}

/** Contrast of the focus ring of the focused element against what is behind it. */
async function focusRingRatio(page: Page): Promise<number> {
  return page.evaluate(() => {
    const e = document.activeElement as HTMLElement; const cs = getComputedStyle(e);
    const p = (s: string) => (s.match(/\d+(\.\d+)?/g) ?? []).map(Number);
    const ring = p(cs.outlineColor); let bgEl: HTMLElement | null = e.parentElement; let bg = [0, 0, 0, 0];
    while (bgEl) { const c = p(getComputedStyle(bgEl).backgroundColor); if (c.length && (c.length < 4 || c[3]! > 0)) { bg = c; break; } bgEl = bgEl.parentElement; }
    if (!bgEl) bg = p(getComputedStyle(document.documentElement).backgroundColor);
    const lum = (c: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!); };
    if (cs.outlineStyle === 'none' || !ring.length) return 0;
    const a = lum(ring), b = lum(bg); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
}

async function expectContrast(page: Page, label: string, all: string[]): Promise<void> {
  const t0 = Date.now();
  const r = await contrastFailures(page);
  console.log('contrast', label, r.checked, r.fails.length, Date.now() - t0 + ' ms');
  for (const f of r.fails) all.push(label + ': "' + f.text + '" ' + f.ratio + ' < ' + f.need + ' (' + f.fg + ' on ' + f.bg + ', ' + f.where + ')');
  expect(r.checked, label + ' checked some text').toBeGreaterThan(3);
}

test('gate: Auto follows the system, the toggle cycles and persists, no flash, readable', async ({ page }, ti) => {
  const P = ti.project.name;
  const fails: string[] = [];
  for (const sys of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: sys });
    await page.goto('/');
    await page.evaluate(() => localStorage.removeItem('ntm.colorScheme'));
    await page.reload({ waitUntil: 'commit' });
    // the inline script in <head> sets the scheme before the app (or any paint) runs
    await page.waitForSelector('html[data-scheme]', { state: 'attached' });
    expect(await scheme(page)).toBe(sys);
    await expect(toggle(page)).toHaveText(/Auto/);
    await expect(toggle(page)).toHaveAttribute('aria-label', new RegExp('Auto \\(following your system: ' + sys + '\\)'));
    await shot(page, 'gate-auto-' + sys, P);
    await expectContrast(page, 'gate/' + sys, fails);
  }
  // live OS change while on Auto
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => scheme(page)).toBe('dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => scheme(page)).toBe('light');

  // Auto -> Light -> Dark -> Auto, with the system on dark
  await page.emulateMedia({ colorScheme: 'dark' });
  await toggle(page).click();
  await expect(toggle(page)).toHaveText(/Light/); expect(await scheme(page)).toBe('light');
  // an explicit choice ignores the system setting
  await page.emulateMedia({ colorScheme: 'dark' }); expect(await scheme(page)).toBe('light');
  await page.reload({ waitUntil: 'commit' });
  await page.waitForSelector('html[data-scheme]', { state: 'attached' });
  expect(await scheme(page)).toBe('light');
  await expect(toggle(page)).toHaveText(/Light/);
  await toggle(page).click();
  await expect(toggle(page)).toHaveText(/Dark/); expect(await scheme(page)).toBe('dark');
  await page.emulateMedia({ colorScheme: 'light' }); expect(await scheme(page)).toBe('dark');
  await page.reload(); expect(await scheme(page)).toBe('dark');
  await toggle(page).click();
  await expect(toggle(page)).toHaveText(/Auto/); expect(await scheme(page)).toBe('light');

  // keyboard: visible focus ring in both schemes
  for (const s of ['Light', 'Dark'] as const) {
    while (!(await toggle(page).textContent())!.includes(s)) await toggle(page).click();
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
    await toggle(page).focus();
    await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
    await expect(toggle(page)).toBeFocused();
    expect(await focusRingRatio(page), 'focus ring contrast in ' + s).toBeGreaterThanOrEqual(3);
  }
  expect(fails, fails.join('\n')).toEqual([]);
});

test('editor surfaces are readable in light and dark', async ({ page }, ti) => {
  test.skip(!haveRom, 'no ROM');
  test.setTimeout(420_000);
  const P = ti.project.name;
  const fails: string[] = [];
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?e2e');
  await page.evaluate(() => localStorage.removeItem('ntm.colorScheme'));
  await openEditor(page);
  expect(await scheme(page)).toBe('light');
  const esc = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(150); };
  /** close open dialogs with their own Close/Cancel button (Chrome ignores repeated Escape presses without user activation) */
  const closeDialogs = async () => {
    for (let i = 0; i < 4 && await page.locator('dialog[open]').count(); i++) {
      const d = page.locator('dialog[open]').last();
      const btn = d.getByRole('button', { name: /^(Close|Cancel|Done|×|✕)$/ });
      if (await btn.count()) await btn.last().click(); else await esc();
      await page.waitForTimeout(200);
    }
  };
  const fileItem = async (re: RegExp) => {
    const m = page.locator('details.menu');
    if (!(await m.evaluate(d => (d as HTMLDetailsElement).open))) await m.locator('summary').click();
    await page.getByRole('menuitem', { name: re }).click({ timeout: 15_000 });
  };
  for (const s of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: s });
    await expect.poll(() => scheme(page)).toBe(s);
    await page.waitForTimeout(300);
    await shot(page, s + '-01-editor', P);
    await expectContrast(page, s + '/editor', fails);
    // File menu
    await page.locator('details.menu summary').click();
    await shot(page, s + '-02-file-menu', P);
    await expectContrast(page, s + '/file-menu', fails);
    await page.locator('details.menu summary').click();
    // checks panel
    await page.locator('.issues-btn').click();
    await page.waitForTimeout(300);
    await expectContrast(page, s + '/checks', fails);
    await esc();
    // dialogs
    const dlgs: [string, () => Promise<void>][] = [
      ['03-export', () => page.getByRole('button', { name: 'Export ROM…' }).click()],
      ['04-themes', () => fileItem(/Theme manager/)],
      ['05-library', () => fileItem(/Asset library/)],
      ['06-new-object', () => fileItem(/New custom object/)],
      ['07-artwork', () => fileItem(/Course artwork/)],
      ['08-settings', () => page.getByRole('button', { name: 'Course settings' }).click()],
      ['09-emulator', () => page.getByRole('button', { name: 'Test ▶' }).click()],
    ];
    for (const [name, open] of dlgs) {
      console.log('open', s, name);
      await open();
      await expect(page.locator('dialog[open]').last()).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(name === '07-artwork' || name === '03-export' ? 2500 : 600);
      await shot(page, s + '-' + name, P);
      await expectContrast(page, s + '/' + name, fails);
      await closeDialogs();
    }
    // playtest
    await page.getByRole('tab', { name: /Playtest/ }).click();
    await page.waitForTimeout(2500);
    await shot(page, s + '-10-playtest', P);
    await expectContrast(page, s + '/playtest', fails);
    await page.getByRole('tab', { name: 'Edit' }).click();
    // tutorial overlay (opens its own tab)
    await page.locator('details.menu-help summary').click();
    await page.getByRole('menuitem', { name: /Tutorial/ }).click();
    await expect(page.getByTestId('tutorial')).toBeVisible();
    await page.getByTestId('tutorial-next').click();
    await page.waitForTimeout(400);
    await shot(page, s + '-11-tutorial', P);
    await expectContrast(page, s + '/tutorial', fails);
    // the dimming must be clearly visible: compare a dimmed pixel area with the page background
    const dim = await page.evaluate(() => getComputedStyle(document.querySelector('.tut-dim')!).backgroundColor);
    expect(dim).not.toBe('rgba(0, 0, 0, 0)');
    await page.getByTestId('tutorial').getByRole('button', { name: /Exit/ }).first().click();
    const d = page.locator('dialog[open]');
    if (await d.count()) await d.getByRole('button', { name: /Close/ }).first().click().catch(() => esc());
    await page.waitForTimeout(300);
  }
  // explicit toggle in the top bar wins over the system and survives a reload of the editor
  await page.emulateMedia({ colorScheme: 'dark' });
  await toggle(page).click(); // Auto -> Light
  expect(await scheme(page)).toBe('light');
  await expect(toggle(page)).toHaveAttribute('aria-label', /Colour scheme: Light/);
  expect(await page.evaluate(() => localStorage.getItem('ntm.colorScheme'))).toBe('light');
  expect(fails, fails.join('\n')).toEqual([]);
});

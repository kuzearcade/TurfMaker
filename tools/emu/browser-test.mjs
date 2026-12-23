// Dev-only: boots tools/emu/fbneo-prototype.html in headless Firefox via Playwright, quick-starts a course/hole and screenshots.
// Usage (from a dir with playwright installed): node browser-test.mjs <url> <outdir> [course] [hole]
import { firefox } from 'playwright';
import { mkdirSync } from 'node:fs';
const [url, out, course = '2', hole = '7'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const browser = await firefox.launch({ headless: true, firefoxUserPrefs: { 'media.volume_scale': '0.0', 'media.autoplay.default': 5 } });
const page = await browser.newPage({ viewport: { width: 1000, height: 1000 } });
page.on('console', m => { if (/error|booted|quick/i.test(m.text())) console.log('console:', m.text().slice(0, 200)); });
const t0 = Date.now();
await page.goto(url + '?auto=1');
await page.waitForFunction(() => window.__booted === true, null, { timeout: 60000 });
console.log('booted in', Date.now() - t0, 'ms');
await page.waitForTimeout(15000);
await page.locator('#screen').screenshot({ path: out + '/attract.png' });
const fps = await page.evaluate(() => new Promise(r => { let n = 0; const s = performance.now(); const f = () => { n++; if (performance.now() - s < 2000) requestAnimationFrame(f); else r(n / 2); }; requestAnimationFrame(f); }));
console.log('rAF fps', fps);
await page.evaluate(([c, h]) => window.__quick(Number(c), Number(h)), [course, hole]);
for (const s of [4, 8, 12, 16]) { await page.waitForTimeout(4000); await page.locator('#screen').screenshot({ path: out + '/hole-' + s + 's.png' }); }
console.log('log', JSON.stringify(await page.evaluate(() => window.__log)));
await browser.close();

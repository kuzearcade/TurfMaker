// Dev-only: boot the MAME WASM prototype in headless, muted Firefox and screenshot. Inputs are sent as key presses.
import { firefox } from 'playwright';
import { mkdirSync } from 'node:fs';
const [url, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const browser = await firefox.launch({ headless: true, firefoxUserPrefs: { 'media.volume_scale': '0.0' } });
const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
page.on('console', m => console.log('console:', m.text().slice(0, 300)));
page.on('pageerror', e => console.log('pageerror:', String(e).slice(0, 500)));
const t0 = Date.now();
await page.goto(url);
await page.waitForFunction(() => window.__log.some(l => /NTM frame/.test(l)), null, { timeout: 120000 }).catch(() => {});
console.log('first frame log after', Date.now() - t0, 'ms');
const key = async (k, hold = 120) => { await page.keyboard.down(k); await page.waitForTimeout(hold); await page.keyboard.up(k); await page.waitForTimeout(400); };
await page.click('#canvas');
await page.waitForTimeout(8000);
await page.locator('#canvas').screenshot({ path: out + '/attract.png' });
await key('5'); await key('1'); await page.waitForTimeout(2000);
for (let i = 0; i < 7; i++) { await key('ControlLeft'); await page.waitForTimeout(1500); }
await page.waitForTimeout(6000);
await page.locator('#canvas').screenshot({ path: out + '/hole.png' });
const fps = await page.evaluate(() => new Promise(r => { let n = 0; const s = performance.now(); const f = () => { n++; if (performance.now() - s < 2000) requestAnimationFrame(f); else r(n / 2); }; requestAnimationFrame(f); }));
console.log('rAF fps', fps);
console.log((await page.evaluate(() => window.__log)).filter(l => /NTM|ERR|error/i.test(l)).slice(-14).join('\n'));
await browser.close();

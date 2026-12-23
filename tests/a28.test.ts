import { describe, it, expect } from 'vitest';
import { completeDigits, parRow, type GlyphSet } from '../src/core/artgen/digits';
import { dsin, dcos, datan2, dhypot } from '../src/core/artgen/detmath';
import { styleFromPalette, holeStrip } from '../src/core/artgen/pictures';
import type { CellColors } from '../src/core/artgen/hole-colors';
import type { RGB } from '../src/core/gfx/neocolor';
import { predictObjectCount } from '../src/core/scene3d/predict';
import { emptyCourse, type Hole } from '../src/core/model/course';
import { validateCourse, objectLimitIssue } from '../src/ui/validate';

const g = (rows: string[]) => Uint8Array.from(rows.join('').split('').map(Number));

describe('completeDigits', () => {
  // thin 1-pixel target style and a chunky source style with a drop shadow (index 2)
  const target: GlyphSet = new Map([
    ['3', g(['1111100', '0000110', '0111100', '0000110', '0000110', '1111100'])],
    ['7', g(['1111110', '1000110', '0001100', '0001100', '0011000', '0011000'])],
  ]);
  const source: GlyphSet = new Map([
    ['1', g(['0021100', '2111100', '2221100', '0021100', '2111111', '2222222'])],
    ['3', g(['2111111', '2222211', '2111111', '2222211', '2111111', '2222222'])],
    ['7', g(['2111111', '2112211', '2222112', '0021120', '0021100', '0022200'])],
  ]);
  it('draws missing digits from another style, ink only, in the target colour', () => {
    const t = new Map(target);
    const missing = completeDigits(t, [{ glyphs: source, h: 6 }], 6, 7);
    expect(t.has('1')).toBe(true);
    expect(missing.sort()).toEqual(['0', '2', '4', '5', '6', '8', '9']);
    const one = t.get('1')!;
    expect(new Set(one)).toEqual(new Set([0, 1])); // no shadow colour
    expect(one.filter(v => v).length).toBeGreaterThan(6);
  });
  it('a total of 71 has no missing digit once completed', () => {
    const t = new Map(target);
    completeDigits(t, [{ glyphs: source, h: 6 }], 6, 7);
    const tpl = { width: 192, height: 16, px: new Uint8Array(192 * 16) };
    const r = parRow(tpl, t, t, [3, 3, 3, 3, 3, 3, 3, 3, 3], 71);
    expect(r.missing).toEqual([]);
  });
});

describe('detmath', () => {
  it('agrees with Math to 1e-12', () => {
    for (let x = -20; x <= 20; x += 0.37) { expect(Math.abs(dsin(x) - Math.sin(x))).toBeLessThan(1e-12); expect(Math.abs(dcos(x) - Math.cos(x))).toBeLessThan(1e-12); }
    for (const [y, x] of [[1, 2], [-3, 0.5], [0, -1], [-1, -1], [5, 0], [0, 0], [2, -7]] as [number, number][]) expect(Math.abs(datan2(y, x) - Math.atan2(y, x))).toBeLessThan(1e-12);
    expect(dhypot(3, 4)).toBe(5);
  });
});

describe('flat map styles', () => {
  const pal: RGB[] = [[0, 0, 0], [16, 96, 208], [236, 236, 176], [96, 200, 40], [40, 120, 24], [160, 248, 72], [184, 156, 88], [8, 64, 8], [104, 56, 16]];
  it('picks the palette entries nearest the map roles', () => {
    const s = styleFromPalette(pal);
    expect(s.surface[6]).toEqual([16, 96, 208]);
    expect(s.surface[0xb]).toEqual([236, 236, 176]);
    expect(s.surface[8]).toEqual([184, 156, 88]);
  });
  it('strips show water, bunkers, paths and trees', () => {
    const W = 20, H = 40, n = W * H;
    const surface = new Uint8Array(n).fill(1), mask = new Uint8Array(n).fill(1);
    for (let x = 0; x < W; x++) { surface[x * H + 20] = 6; surface[x * H + 21] = 6; }
    for (let y = 5; y < 9; y++) for (let x = 5; x < 9; x++) surface[x * H + y] = 0xb;
    for (let y = 25; y < 39; y++) surface[15 * H + y] = 8;
    const cc: CellColors = { width: W, height: H, rgb: new Uint8Array(n * 3), surface, mask };
    const st = { ...styleFromPalette(pal), shadow: pal[8]! };
    const img = holeStrip(cc, 20, st, [{ x: 40, y: 400 }]);
    const colours = new Set<string>();
    for (let i = 0; i < img.width * img.height; i++) if (img.data[i * 4 + 3]) colours.add(img.data.slice(i * 4, i * 4 + 3).join(','));
    for (const c of [pal[1]!, pal[2]!, pal[6]!, pal[7]!, pal[8]!]) expect(colours.has(c.join(','))).toBe(true);
  });
});

describe('object count with 3D-view stamps', () => {
  // synthetic surface: words 0..15 are their own surface over the whole cell
  const surface = (w: number) => w & 0xf;
  function hole(): Hole {
    const W = 30, H = 60;
    const terrain = new Uint16Array(W * H).fill(1);
    for (let y = 4; y < 10; y++) for (let x = 12; x < 18; x++) terrain[y * W + x] = 3;   // green
    for (let y = 10; y < 55; y++) for (let x = 12; x < 18; x++) terrain[y * W + x] = 0;  // fairway
    return { number: 1, name: 'H', notes: '', par: 4, width: W, height: H, theme: 'game:theme/usa', terrain,
      objects: [{ asset: 'game:usa/obj/3', type: 3, flags: 0, x: 240, y: 100 }, { asset: 'game:usa/obj/7', type: 7, flags: 1, x: 240, y: 900 }],
      tee: { x: 240, y: 900 }, pins: [{ x: 240, y: 100 }], mounds: [], wind: { enabled: true } };
  }
  it('counts the stamps the export adds for painted greens and bunkers', () => {
    const h = hole();
    const before = predictObjectCount(h, surface);
    expect(before.regenerated).toBe(true);
    expect(before.byType.green).toBe(1);
    for (const [cx, cy] of [[5, 20], [24, 30], [5, 40]] as [number, number][]) for (let y = cy; y < cy + 3; y++) for (let x = cx; x < cx + 3; x++) h.terrain[y * h.width + x] = 0xb;
    const after = predictObjectCount(h, surface);
    expect(after.byType.bunker).toBe(3);
    expect(after.count).toBe(before.count + 3);
  });
  it('the editor check reports the full count', () => {
    const h = hole();
    for (let i = 0; i < 42; i++) h.objects.push({ asset: 'game:usa/obj/4', type: 4, flags: 0, x: 32, y: 32 + i * 16 });
    for (let y = 30; y < 33; y++) for (let x = 3; x < 6; x++) h.terrain[y * h.width + x] = 0xb;
    const counter = (m: Hole) => predictObjectCount(m, surface);
    expect(h.objects.length).toBe(44);
    expect(objectLimitIssue(h, 1)).toBeUndefined();                 // plain count: fits
    const issue = objectLimitIssue(h, 1, counter)!;                // + green and bunker stamps: 46
    expect(issue.severity).toBe('error');
    expect(issue.message).toMatch(/would have 46 object records/);
    const c = emptyCourse('2026-12-23T00:00:00.000Z'); c.holes[0] = h;
    expect(validateCourse(c, undefined, 0, { objectCount: counter }).some(i => i.hole === 1 && /3D-view stamps/.test(i.message))).toBe(true);
  });
});

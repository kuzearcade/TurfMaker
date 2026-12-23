// Synthetic tests for the A18 additions: playing-line yardage, the best-score picture patch and
// the second-generation identity pictures (no ROM data).
import { P1Image } from '../src/core/rom/p1';
import { playingLine } from '../src/core/identity/yardage';
import {
  PICTURE_SITE, PICTURE_HOOK_SIZE, originalWords, buildPictureHook, setSecondLayer, installedPictureHook, checkPictureSite,
} from '../src/core/patches/australia-picture';
import { cardPhoto, panelSilhouette, greenEmblem, autoLevel } from '../src/core/artgen/identity-art';
import type { CellColors } from '../src/core/artgen/hole-colors';
import { createImage } from '../src/core/gfx/image';
import type { Hole } from '../src/core/course/types';

const blank = () => P1Image.fromFile(new Uint8Array(0x200000));

// 20 x 60 cells: fairway goes up from the tee at the bottom left, then turns right to the green (a dogleg)
function dogleg(): { h: Hole; s: Uint8Array } {
  const W = 20, H = 60, s = new Uint8Array(W * H).fill(5);
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) {
    if (x >= 2 && x <= 6 && y >= 8) s[x * H + y] = 0;          // long leg up the left side
    if (y >= 4 && y <= 10 && x >= 2) s[x * H + y] = 0;         // short leg across the top
    if (x >= 15 && x <= 18 && y >= 4 && y <= 10) s[x * H + y] = 3; // green top right
  }
  const h = { width: W, height: H, par: 4, map: new Uint16Array(W * H), objects: [{ type: 7, flags: 0, x: 4 * 16 + 8, y: 56 * 16 }], pins: Array(8).fill({ x: 17 * 16, y: 7 * 16 }) } as unknown as Hole;
  return { h, s };
}

describe('playing-line yardage', () => {
  it('follows a dogleg instead of cutting across out of bounds', () => {
    const { h, s } = dogleg();
    const pl = playingLine(blank(), h, s)!;
    expect(pl.straightYards).toBeCloseTo(Math.hypot(17 * 16 - 72, 7 * 16 - 56 * 16) / 4, 5);
    expect(pl.yards).toBeGreaterThan(pl.straightYards * 1.1);
    // about up 49 cells and across 13 cells, 4 yards per cell
    expect(pl.yards).toBeGreaterThan(220);
    expect(pl.yards).toBeLessThan(260);
  });
  it('measures a par 3 as the straight carry', () => {
    const { h, s } = dogleg();
    (h as { par: number }).par = 3;
    const pl = playingLine(blank(), h, s)!;
    expect(pl.yards).toBe(pl.straightYards);
  });
  it('equals the straight line on an all-fairway hole', () => {
    const { h } = dogleg();
    const s = new Uint8Array(h.width * h.height);
    const pl = playingLine(blank(), h, s)!;
    expect(pl.yards).toBeCloseTo(pl.straightYards, 0);
  });
});

describe('best-score picture patch', () => {
  const SECOND = 0x239000; // any address
  const withSite = () => { const p = blank(); originalWords(SECOND).forEach((w, i) => p.w16(PICTURE_SITE + 2 * i, w)); return p; };
  it('refuses a ROM without the expected code', () => {
    expect(() => checkPictureSite(blank())).toThrow();
    expect(() => checkPictureSite(withSite())).not.toThrow();
  });
  it('builds a table + hook and a 24-byte site', () => {
    const b = buildPictureHook(0x250000, [1, 2, 3, 4]);
    expect(b.bytes.length).toBe(PICTURE_HOOK_SIZE);
    expect(b.site.bytes.length).toBe(24);
    expect([b.site.bytes[0], b.site.bytes[1]]).toEqual([0x4e, 0xb9]);
    expect((b.site.bytes[2]! << 24 | b.site.bytes[3]! << 16 | b.site.bytes[4]! << 8 | b.site.bytes[5]!) >>> 0).toBe(0x250010);
    // ends with movem.l (a7)+,d0/a1 and rts
    const n = b.bytes.length;
    expect([...b.bytes.slice(n - 6)]).toEqual([0x4c, 0xdf, 0x02, 0x01, 0x4e, 0x75]);
  });
  it('installs only when needed and then just edits the table', () => {
    const p = withSite(), orig = withSite();
    let next = 0x250000;
    const alloc = (n: number) => { const a = next; next += n; return a; };
    expect(setSecondLayer(p, orig, 3, SECOND, alloc)).toBeUndefined(); // same as the original game
    expect(installedPictureHook(p)).toBeUndefined();
    const hook = setSecondLayer(p, orig, 0, SECOND, alloc)!;
    expect(hook).toBe(0x250010);
    expect(installedPictureHook(p)).toBe(hook);
    expect([0, 1, 2, 3].map(i => p.u32(0x250000 + 4 * i))).toEqual([SECOND, 0, 0, SECOND]);
    expect(setSecondLayer(p, orig, 3, 0, alloc)).toBe(hook);
    expect(p.u32(0x25000c)).toBe(0);
    expect(next).toBe(0x250000 + PICTURE_HOOK_SIZE);
  });
});

function fakeCells(): { cc: CellColors; h: Hole } {
  const { h, s } = dogleg();
  const n = h.width * h.height, rgb = new Uint8Array(n * 3), mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const c = s[i] === 0 ? [40, 120, 40] : s[i] === 3 ? [60, 150, 60] : [20, 70, 20];
    rgb.set(c, i * 3); mask[i] = s[i] === 5 ? 0 : 1;
  }
  return { cc: { width: h.width, height: h.height, rgb, surface: s, mask }, h };
}

describe('identity pictures (A18)', () => {
  it('card photo is bright with sky on top', () => {
    const { cc, h } = fakeCells();
    const img = cardPhoto(cc, h, 80, 64);
    expect([img.width, img.height]).toEqual([80, 64]);
    const at = (x: number, y: number) => [0, 1, 2].map(k => img.data[(y * 80 + x) * 4 + k]!);
    expect(at(40, 2)[2]).toBeGreaterThan(200); // sky
    let sum = 0;
    for (let y = 20; y < 64; y++) for (let x = 0; x < 80; x++) sum += at(x, y)[1]!;
    expect(sum / (44 * 80)).toBeGreaterThan(90); // stretched ground is not dark
  });
  it('panel silhouette fills the frame and marks the green', () => {
    const { cc, h } = fakeCells();
    const s = panelSilhouette(cc, h, 96, 64);
    expect(s.img.width).toBeGreaterThan(70);
    expect(s.img.width).toBeLessThanOrEqual(96);
    expect(s.img.height).toBeLessThanOrEqual(64);
    const o = (s.pin[1] * s.img.width + s.pin[0]) * 4;
    expect([s.img.data[o], s.img.data[o + 1], s.img.data[o + 2]]).toEqual([255, 255, 8]);
  });
  it('emblem has a green, a white stick and a red pennant', () => {
    const { cc, h } = fakeCells();
    const img = greenEmblem(cc, h, 96, 48);
    let red = 0, white = 0, green = 0;
    for (let i = 0; i < 96 * 48; i++) {
      const r = img.data[4 * i]!, g = img.data[4 * i + 1]!, b = img.data[4 * i + 2]!;
      if (img.data[4 * i + 3]! < 128) continue;
      if (r > 190 && g < 80) red++; else if (r > 240 && g > 240 && b > 240) white++; else if (g > r + 40) green++;
    }
    expect(red).toBeGreaterThan(20); expect(white).toBeGreaterThan(10); expect(green).toBeGreaterThan(1000);
  });
  it('autoLevel stretches a dull image', () => {
    const img = createImage(4, 1);
    [[40, 60, 40], [50, 70, 50], [60, 80, 60], [70, 90, 70]].forEach((c, i) => { img.data.set([...c, 255], i * 4); });
    autoLevel(img, 20, 240, 1);
    expect(img.data[1]).toBeLessThan(40);
    expect(img.data[13]).toBeGreaterThan(200);
  });
});

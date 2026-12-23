import { P1Image, P1_SIZE } from '../src/core/rom/p1';
import {
  decodeSpriteTile, encodeSpriteTile, writeSpriteTile, spriteTileIsBlank, decodeFixTile, encodeFixTile,
  neoWordToRgb5, rgb5ToNeoWord, neoWordToRgb, parseFrame, frameBounds, renderFrame, SpriteTiles,
  terrainAttr, terrainSprite, renderTerrain, HwPalettes, readPaletteRequestList, surfaceAt, readBankPalette,
} from '../src/core/gfx';

function rnd(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) >>> 24) & 15; }
function blankP1(): P1Image { return P1Image.fromFile(new Uint8Array(P1_SIZE)); }

describe('sprite tiles', () => {
  it('round-trips random tiles', () => {
    const r = rnd(1);
    const c1 = new Uint8Array(64 * 4), c2 = new Uint8Array(64 * 4);
    for (let t = 0; t < 4; t++) {
      const px = Array.from({ length: 256 }, r);
      writeSpriteTile(c1, c2, t, px);
      expect(Array.from(decodeSpriteTile(c1, c2, t))).toEqual(px);
    }
  });
  it('uses the hardware bit layout', () => {
    // pixel (0,0) colour 1 -> left half (byte 32 of C1), bit 0
    const px = new Array(256).fill(0); px[0] = 1; px[15] = 8; // (15,0) colour 8 -> right half, C2 byte 1, bit 7
    const { c1, c2 } = encodeSpriteTile(px);
    expect(c1[32]).toBe(1); expect(c2[1]).toBe(0x80);
  });
  it('detects blank tiles', () => {
    const c1 = new Uint8Array(128), c2 = new Uint8Array(128); c2[64 + 5] = 1;
    expect(spriteTileIsBlank(c1, c2, 0)).toBe(true); expect(spriteTileIsBlank(c1, c2, 1)).toBe(false);
  });
});

describe('fix tiles', () => {
  it('round-trips', () => {
    const r = rnd(2); const px = Array.from({ length: 64 }, r);
    expect(Array.from(decodeFixTile(encodeFixTile(px), 0))).toEqual(px);
  });
  it('places columns 0-1 at byte 16, low nibble left', () => {
    const px = new Array(64).fill(0); px[0] = 3; px[1] = 5;
    expect(encodeFixTile(px)[16]).toBe(0x53);
  });
});

describe('colours', () => {
  it('round-trips colour words', () => {
    for (const [r, g, b] of [[0, 0, 0], [31, 31, 31], [1, 2, 3], [17, 30, 8]] as const) {
      const w = rgb5ToNeoWord(r, g, b);
      expect(neoWordToRgb5(w)).toEqual({ r, g, b, dark: false });
    }
    expect(neoWordToRgb(0x7fff)).toEqual([255, 255, 255]);
    expect(neoWordToRgb(0x8000)).toEqual([0, 0, 0]);
  });
});

describe('palette bank and request lists', () => {
  it('reads palettes and lists', () => {
    const p1 = blankP1();
    p1.w8(0xad730 + 64 * 2 + 4 * 3, 31);
    expect(readBankPalette(p1, 2)[3]).toEqual({ r: 31, g: 0, b: 0 });
    p1.w16(0x60000, 0x10); p1.w16(0x60002, 2); p1.w16(0x60004, 0x11); p1.w16(0x60006, 7); p1.w16(0x60008, 0xffff);
    expect(readPaletteRequestList(p1, 0x60000)).toEqual([{ slot: 0x10, bank: 2 }, { slot: 0x11, bank: 7 }]);
  });
});

describe('frames', () => {
  it('parses and renders a two-part frame', () => {
    const p1 = blankP1();
    const a = 0x88000;
    p1.w8(a, 2); p1.w8(a + 1, 0);
    p1.w16(a + 2, 0); p1.w16(a + 4, 0); p1.w8(a + 6, 1); p1.w8(a + 7, 2); p1.w16(a + 8, 1); p1.w16(a + 10, 0);
    p1.w16(a + 12, 16); p1.w16(a + 14, 0xfff0 & 0xffff); p1.w8(a + 16, 1); p1.w8(a + 17, 1); p1.w16(a + 18, 1);
    const f = parseFrame(p1, a);
    expect(f.parts.length).toBe(2); expect(f.size).toBe(20);
    expect(frameBounds(f)).toEqual({ left: 0, top: 0, right: 32, bottom: 32 });
    const c1 = new Uint8Array(128), c2 = new Uint8Array(128);
    writeSpriteTile(c1, c2, 1, new Array(256).fill(2));
    const pal = Array.from({ length: 16 }, (_, i) => [i, i, i] as const);
    const { image } = renderFrame(f, new SpriteTiles(c1, c2), pal);
    expect(image.width).toBe(32);
    expect(image.data[3]).toBe(255);                       // (0,0) from tile 1
    expect(image.data[((16) * 32 + 0) * 4 + 3]).toBe(0);    // (0,16) tile 0 transparent
    expect(image.data[((16) * 32 + 16) * 4]).toBe(2);       // second part at (16,16)
  });
});

describe('terrain', () => {
  it('converts map words like terrain_tile_convert', () => {
    const p1 = blankP1();
    p1.w16(0x599d2 + 2 * 3, 0x1300);
    p1.w8(0x58d18 + 0x22, 0x15);
    p1.w16(0x58e18 + 2 * 5, 0x2101);
    expect(terrainAttr(p1, 0x190)).toBe(0x1300);
    expect(terrainAttr(p1, 0x90)).toBe(0x1700);
    expect(terrainAttr(p1, 0x0e22)).toBe(0x1700);
    expect(terrainAttr(p1, 0x1005)).toBe(0x2101);
    expect(terrainAttr(p1, 0x1300)).toBe(0x3a00);
    const s = terrainSprite(p1, 0x1005);
    expect(s.tile).toBe(0x6005); expect(s.palette).toBe(0x21); expect(s.hflip).toBe(true);
  });
  it('renders a column-major map', () => {
    const p1 = blankP1();
    p1.w16(0x599d2, 0x1000);
    const c1 = new Uint8Array(64 * 0x5003), c2 = new Uint8Array(64 * 0x5003);
    writeSpriteTile(c1, c2, 0x5001, new Array(256).fill(1));
    writeSpriteTile(c1, c2, 0x5002, new Array(256).fill(2));
    const pals = new HwPalettes(); pals.words[0x10 * 16 + 1] = 0x7fff; pals.words[0x10 * 16 + 2] = 0x0f00;
    const img = renderTerrain(p1, { width: 2, height: 1, cells: Uint16Array.from([1, 2]) }, new SpriteTiles(c1, c2), pals);
    expect(img.width).toBe(32); expect(img.height).toBe(16);
    expect(img.data[0]).toBe(255); expect(img.data[16 * 4]).toBeGreaterThan(200); expect(img.data[16 * 4 + 1]).toBeLessThan(10);
  });
});

describe('surface query', () => {
  it('follows the special id ranges', () => {
    const p1 = blankP1();
    expect(surfaceAt(p1, 0xd10, 0, 0)).toBe(0);
    expect(surfaceAt(p1, 0xe10, 0, 0)).toBe(1);
    expect(surfaceAt(p1, 0x100d, 0, 0)).toBe(7);
    expect(surfaceAt(p1, 0x1010, 0, 0)).toBe(5);
    expect(surfaceAt(p1, 0x12a0, 0, 0)).toBe(8);
    expect(surfaceAt(p1, 0xc90, 3, 3)).toBe(8);
    // 0xCA1: quadrant index (x<8 ? 1 : 0) | (y<8 ? 2 : 0); bit 0 set -> 8 for x>=8,y>=8
    expect(surfaceAt(p1, 0xca1, 12, 12)).toBe(8);
    expect(surfaceAt(p1, 0xca1, 2, 12)).toBe(5);
  });
  it('uses block pairs and bit shapes', () => {
    const p1 = blankP1();
    p1.w16(0x5bae2 + 4, 0x11); p1.w16(0x5bae2 + 6, 0x22);   // block 1 (ids 0x80-0xff)
    p1.w16(0x5b73a + 1 * 32 + 4 * 2, 0x8000);               // shape 1, row 4, x=0 set
    expect(surfaceAt(p1, 0x81, 0, 4)).toBe(0x22);
    expect(surfaceAt(p1, 0x81, 1, 4)).toBe(0x11);
    expect(surfaceAt(p1, 0x91, 4, 0)).toBe(0x11);           // (id & 0x1f) == 0x11 -> first
    expect(surfaceAt(p1, 0x90, 4, 0)).toBe(0x22);           // 0x90 -> second
    expect(surfaceAt(p1, 0xa1, 15, 4)).toBe(0x22);          // orientation 2 mirrors x: x=15 reads mask x=0
    expect(surfaceAt(p1, 0xa1, 0, 4)).toBe(0x11);
  });
});

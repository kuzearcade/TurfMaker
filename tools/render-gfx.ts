/**
 * LOCAL-ONLY renderer: writes PNGs of every original hole (terrain, surface
 * overlay), palette and tile atlases into local/renders/. Outputs contain game
 * graphics and must never be committed (local/ is gitignored).
 *
 * Run: NTM_RENDER=1 npm run test:local -- gfx-render
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import type { P1Image } from '../src/core/rom/p1';
import {
  SpriteTiles, terrainPalettes, renderTerrain, cellSurface, createImage, blitIndexed, type RgbaImage,
  bankPaletteRgb, PALETTE_BANK_COUNT, decodeFixTile, parseFrameBank, renderFrame, type TerrainMap,
} from '../src/core/gfx';

function crc32(buf: Uint8Array): number {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]!) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function encodePng(img: RgbaImage): Uint8Array {
  const raw = new Uint8Array((img.width * 4 + 1) * img.height);
  for (let y = 0; y < img.height; y++) {
    raw[y * (img.width * 4 + 1)] = 0;
    raw.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), y * (img.width * 4 + 1) + 1);
  }
  const chunks: Uint8Array[] = [];
  const chunk = (type: string, data: Uint8Array) => {
    const b = new Uint8Array(12 + data.length); const dv = new DataView(b.buffer);
    dv.setUint32(0, data.length); for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i);
    b.set(data, 8); dv.setUint32(8 + data.length, crc32(b.subarray(4, 8 + data.length))); chunks.push(b);
  };
  const ihdr = new Uint8Array(13); const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, img.width); dv.setUint32(4, img.height); ihdr[8] = 8; ihdr[9] = 6;
  chunk('IHDR', ihdr); chunk('IDAT', new Uint8Array(deflateSync(raw))); chunk('IEND', new Uint8Array(0));
  const sig = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const out = new Uint8Array(sig.length + chunks.reduce((s, c) => s + c.length, 0));
  out.set(sig); let o = sig.length; for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/** Minimal hole map read (the real parser lives in src/core/course). */
export function readHoleMap(p1: P1Image, course: number, hole: number): TerrainMap & { block: number } {
  const table = p1.u32(0x57b44 + course * 4);
  const block = p1.u32(table + 24 * hole);
  const width = p1.u16(block + 0x12), height = p1.u16(block + 0x14);
  const cells = new Uint16Array(width * height);
  let a = block + 0x16, o = 0;
  for (;;) {
    let v = p1.u16(a); a += 2;
    if (v === 0xffff) break;
    let n = 1;
    if (v & 0x8000) v &= 0x7fff; else { n = p1.u16(a); a += 2; }
    for (let i = 0; i < n && o < cells.length; i++) cells[o++] = v;
  }
  return { width, height, cells, block };
}

const SURF_COLORS: Record<number, [number, number, number]> = {
  0: [60, 200, 60], 1: [20, 110, 20], 2: [230, 210, 120], 3: [150, 255, 150], 5: [200, 40, 40],
  6: [40, 90, 230], 7: [120, 0, 120], 8: [40, 200, 230], 11: [150, 150, 150],
};

export function renderAll(p1: P1Image, c1: Uint8Array, c2: Uint8Array, s1: Uint8Array, outDir = 'local/renders'): string[] {
  mkdirSync(outDir, { recursive: true });
  const tiles = new SpriteTiles(c1, c2);
  const pals = terrainPalettes(p1);
  const written: string[] = [];
  const save = (name: string, img: RgbaImage) => { const f = outDir + '/' + name; writeFileSync(f, encodePng(img)); written.push(f); };
  const names = ['c0-usa', 'c1-germany', 'c2-japan', 'c3-australia'];
  for (let c = 0; c < 4; c++) {
    for (let h = 1; h <= 18; h++) {
      const m = readHoleMap(p1, c, h);
      const img = renderTerrain(p1, m, tiles, pals);
      save(names[c] + '-h' + String(h).padStart(2, '0') + '.png', img);
      const s = createImage(m.width * 4, m.height * 4);
      for (let x = 0; x < m.width; x++) for (let y = 0; y < m.height; y++) {
        const col = SURF_COLORS[cellSurface(p1, m.cells[x * m.height + y]!)] ?? [255, 0, 255];
        for (let yy = 0; yy < 4; yy++) for (let xx = 0; xx < 4; xx++) {
          const o = ((y * 4 + yy) * s.width + x * 4 + xx) * 4; s.data[o] = col[0]; s.data[o + 1] = col[1]; s.data[o + 2] = col[2]; s.data[o + 3] = 255;
        }
      }
      save(names[c] + '-h' + String(h).padStart(2, '0') + '-surface.png', s);
    }
  }
  const pa = createImage(16 * 8, PALETTE_BANK_COUNT * 4);
  for (let p = 0; p < PALETTE_BANK_COUNT; p++) {
    const rgb = bankPaletteRgb(p1, p);
    for (let k = 0; k < 16; k++) for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) {
      const o = ((p * 4 + y) * pa.width + k * 8 + x) * 4; pa.data[o] = rgb[k]![0]; pa.data[o + 1] = rgb[k]![1]; pa.data[o + 2] = rgb[k]![2]; pa.data[o + 3] = 255;
    }
  }
  save('palette-bank.png', pa);
  const ta = createImage(64 * 16, (0x2000 / 64) * 16, [255, 0, 255]);
  for (let id = 0; id < 0x2000; id++) {
    const t = 0x5000 + id; if (t >= tiles.count) break;
    blitIndexed(ta, tiles.get(t), 16, pals.rgb(0x10 + ((id >> 9) & 7)), (id % 64) * 16, Math.floor(id / 64) * 16, { transparent0: false });
  }
  save('terrain-tiles-raw.png', ta);
  const grey = Array.from({ length: 16 }, (_, i) => [i * 17, i * 17, i * 17] as const);
  const fa = createImage(64 * 8, 64 * 8);
  for (let t = 0; t < 0x1000; t++) blitIndexed(fa, decodeFixTile(s1, t), 8, grey, (t % 64) * 8, Math.floor(t / 64) * 8, { transparent0: false });
  save('fix-tiles.png', fa);
  const frames = parseFrameBank(p1);
  const sheet = createImage(1600, 1600, [40, 40, 60]);
  let fx = 0, fy = 0, rowH = 0;
  for (let i = 0; i < frames.length; i += 40) {
    const { image } = renderFrame(frames[i]!, tiles, grey);
    if (fx + image.width > sheet.width) { fx = 0; fy += rowH + 4; rowH = 0; }
    if (fy + image.height > sheet.height) break;
    for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
      const si = (y * image.width + x) * 4; if (!image.data[si + 3]) continue;
      const di = ((fy + y) * sheet.width + fx + x) * 4; sheet.data.set(image.data.subarray(si, si + 4), di);
    }
    fx += image.width + 4; rowH = Math.max(rowH, image.height);
  }
  save('frames-sample.png', sheet);
  writeFileSync(outDir + '/frame-count.txt', String(frames.length));
  return written;
}

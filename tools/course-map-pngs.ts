/**
 * LOCAL-ONLY sanity view of raw hole maps: one PNG per original hole in local/course-maps/, colouring each
 * terrain word by its value range (hue = high byte, shade = low byte) with objects, pins and tee marked.
 * Outputs are derived from the ROM and must never be committed (local/ is gitignored).
 *
 * Run: NTM_COURSE_PNG=1 npm run test:local -- course-maps
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import type { P1Image } from '../src/core/rom/p1';
import { readAllCourses, type Hole } from '../src/core/course';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b: Uint8Array): number { let c = 0xffffffff; for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length); const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8); dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length))); return out;
}
function png(w: number, h: number, rgb: Uint8Array): Uint8Array {
  const raw = new Uint8Array((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  const ihdr = new Uint8Array(13); const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 2;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
function hsv(h: number, s: number, v: number): [number, number, number] {
  const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  const m = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6]!;
  return [m[0]! * 255, m[1]! * 255, m[2]! * 255];
}

const SCALE = 4;
export function holeMapPng(h: Hole): Uint8Array {
  const W = h.width * SCALE, H = h.height * SCALE; const rgb = new Uint8Array(W * H * 3);
  const put = (x: number, y: number, c: [number, number, number]) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return; const i = (y * W + x) * 3; rgb[i] = c[0]; rgb[i + 1] = c[1]; rgb[i + 2] = c[2];
  };
  for (let cx = 0; cx < h.width; cx++) for (let cy = 0; cy < h.height; cy++) {
    const v = h.map[cx * h.height + cy]!;
    const c = v === 0 ? [0, 0, 0] as [number, number, number] : hsv(((v >> 8) * 0.137) % 1, 0.65, 0.35 + 0.6 * ((v & 0xff) / 255));
    for (let dx = 0; dx < SCALE; dx++) for (let dy = 0; dy < SCALE; dy++) put(cx * SCALE + dx, cy * SCALE + dy, c);
  }
  const mark = (ux: number, uy: number, c: [number, number, number], r = 2) => {
    const px = Math.round(ux / 16 * SCALE), py = Math.round(uy / 16 * SCALE);
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) put(px + dx, py + dy, c);
  };
  for (const o of h.objects.slice(1)) mark(o.x, o.y, o.type === 7 ? [255, 255, 255] : [255, 255, 0], o.type === 7 ? 3 : 1);
  for (const p of h.pins) mark(p.x, p.y, [255, 0, 0], 1);
  for (const c of h.cupGrid) mark(c.x, c.y, [0, 255, 255], 0);
  return png(W, H, rgb);
}

export function writeCourseMapPngs(p1: P1Image, dir = 'local/course-maps'): number {
  mkdirSync(dir, { recursive: true });
  let n = 0;
  for (const c of readAllCourses(p1)) c.holes.forEach((h, i) => {
    writeFileSync(dir + '/course' + c.course + '-hole' + String(i + 1).padStart(2, '0') + '.png', holeMapPng(h)); n++;
  });
  return n;
}

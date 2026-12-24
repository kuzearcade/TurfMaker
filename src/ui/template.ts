/**
 * Starter layout for holes of a new course: out-of-bounds frame, rough, a fairway
 * corridor, a round green with 8 pin positions, the tee and the green marker record, so a
 * new course starts with (almost) no problems. Terrain words come from the catalogue's
 * solid brushes; when auto-tiling is available the shapes are re-painted through it so the
 * edges look like the original courses.
 */
import type { Hole } from '../core/model/course';
import { UNITS_PER_CELL } from './units';

export interface TemplateWords { out: number; rough: number; fairway: number; green: number }
export interface TemplatePainter {
  cells(hole: Hole, cells: Iterable<[number, number]>, cls: number, write: (index: number, word: number) => void): unknown;
  dab(hole: Hole, cx: number, cy: number, radius: number, cls: number, write: (index: number, word: number) => void): unknown;
}

/** Surface codes used by the auto-tiler (docs/format/terrain.md). */
const S_FAIRWAY = 0, S_ROUGH = 1, S_GREEN = 3;

export function starterHole(hole: Hole, words: TemplateWords, painter?: TemplatePainter): Hole {
  const { width: w, height: hgt } = hole;
  const t = hole.terrain;
  const cx = w / 2;
  const greenY = Math.min(16, Math.max(6, Math.round(hgt * 0.12)));
  const greenR = Math.max(2, Math.min(4, Math.floor(w / 8)));
  const teeY = hgt - Math.max(6, Math.round(hgt * 0.08));
  const fwHalf = Math.max(2, Math.min(5, Math.floor(w / 6)));
  const inGreen = (x: number, y: number) => (x + 0.5 - cx) ** 2 + (y + 0.5 - greenY) ** 2 <= greenR * greenR;
  const inFairway = (x: number, y: number) => y >= greenY + greenR - 1 && y <= teeY + 2 && Math.abs(x + 0.5 - cx) <= fwHalf;
  const rough0 = Math.min(4, Math.floor(w / 6));
  for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x;
    if (x < 2 || y < 2 || x >= w - 2 || y >= hgt - 2) { t[k] = 0; continue; }
    if (x < rough0 || x >= w - rough0 || y < 3 || y >= hgt - 3) { t[k] = words.out; continue; }
    t[k] = inGreen(x, y) ? words.green : inFairway(x, y) ? words.fairway : words.rough;
  }
  if (painter) {
    const write = (k: number, v: number) => { t[k] = v; };
    const all: [number, number][] = [], fw: [number, number][] = [];
    for (let y = 3; y < hgt - 3; y++) for (let x = rough0; x < w - rough0; x++) { all.push([x, y]); if (inFairway(x, y)) fw.push([x, y]); }
    try {
      painter.cells(hole, all, S_ROUGH, write);
      painter.cells(hole, fw, S_FAIRWAY, write);
      painter.dab(hole, cx, greenY + 0.5, greenR, S_GREEN, write);
    } catch { /* keep the plain layout */ }
  }
  return placeMarkers(hole, { x: cx, y: teeY + 0.5 }, { x: cx, y: greenY + 0.5 }, greenR);
}

/** Tee, 8 pins around the middle of the green, and the flag, tee and green marker records. Positions and radius in cells. */
export function placeMarkers(hole: Hole, tee: { x: number; y: number }, green: { x: number; y: number }, greenR: number): Hole {
  const u = UNITS_PER_CELL;
  const gx = Math.round(green.x * u), gy = Math.round(green.y * u);
  hole.tee = { x: Math.round(tee.x * u), y: Math.round(tee.y * u) };
  const pr = Math.max(8, Math.round(greenR * u * 0.45));
  hole.pins = Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2;
    const r = i === 0 ? 0 : pr * (i % 2 ? 1 : 0.6);
    return { x: Math.round(gx + Math.cos(a) * r), y: Math.round(gy + Math.sin(a) * r) };
  });
  hole.mounds = [];
  // flag (type 3), the type-0 green marker (no actor: flag bit 2) and the tee record (type 7)
  hole.objects = [
    { asset: 'game:usa/obj/3', type: 3, flags: 0, x: gx, y: gy },
    { asset: 'game:usa/obj/7', type: 7, flags: 1, x: hole.tee.x, y: hole.tee.y },
    { asset: 'game:usa/obj/0', type: 0, flags: 4, x: gx, y: gy },
  ];
  return hole;
}

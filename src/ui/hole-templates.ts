/**
 * Hole templates: our own layouts built on classic golf design ideas. They are drawn from the numbers
 * below (all in cells, tee at the bottom), not traced from real courses or copied from the game.
 * The surfaces are painted through the auto-tiler, so edges look like the original courses.
 */
import type { Hole, HoleObject } from '../core/model/course';
import { placeMarkers, type TemplatePainter, type TemplateWords } from './template';
import { UNITS_PER_CELL } from './units';

/** A round brush stop: x, y, radius. */
export type Dab = readonly [number, number, number];
export interface HoleTemplate {
  id: string; name: string; par: 3 | 4 | 5; width: number; height: number;
  idea: string;
  tee: readonly [number, number];
  /** strokes joined from stop to stop; lakes lie under the fairway, creeks cut through it */
  lakes?: readonly (readonly Dab[])[];
  fairway: readonly (readonly Dab[])[];
  creeks?: readonly (readonly Dab[])[];
  green: readonly Dab[];
  bunkers?: readonly Dab[];
  trees?: readonly (readonly [number, number])[];
}

export const HOLE_TEMPLATES: readonly HoleTemplate[] = [
  { id: 'redan', name: 'Redan', par: 3, width: 40, height: 62, tee: [20, 55],
    idea: 'An angled green behind a deep front bunker: aim at the open side and let the ball run, or carry the sand.',
    fairway: [[[24, 26, 3], [24, 20, 3.5]]], green: [[17, 16, 3], [22, 13, 3]], bunkers: [[14, 22.5, 2.2], [27, 7, 1.6]],
    trees: [[8, 12], [9, 34], [32, 30], [33, 14], [7, 44], [32, 46]] },
  { id: 'short', name: 'Ring of sand', par: 3, width: 36, height: 46, tee: [18, 40],
    idea: 'A wedge to a green ringed by bunkers. Short, but there is no easy miss.',
    fairway: [[[18, 14, 5]]], green: [[18, 12, 4]], bunkers: [[10.5, 12, 1.9], [25.5, 12, 1.9], [13.5, 20.5, 1.8], [22.5, 20.5, 1.8]],
    trees: [[8, 24], [28, 25], [7, 34], [29, 35]] },
  { id: 'island', name: 'Island green', par: 3, width: 44, height: 58, tee: [22, 51],
    idea: 'Water all round the green: the tee shot carries or it is lost.',
    lakes: [[[22, 16, 12], [22, 24, 11]]], fairway: [[[22, 15, 7]]], green: [[22, 15, 4.2]],
    trees: [[8, 40], [36, 40], [9, 48], [35, 47]] },
  { id: 'cape', name: 'Cape', par: 4, width: 56, height: 112, tee: [14, 104],
    idea: 'The fairway bends round a lake. The more water you carry from the tee, the shorter the second shot.',
    lakes: [[[10, 76, 5], [13, 60, 7.5], [18, 42, 9], [24, 28, 7]]],
    fairway: [[[18, 87, 5], [27, 66, 6], [37, 46, 6], [41, 30, 5], [39, 18, 5]]], green: [[39, 14, 4]], bunkers: [[47.5, 17, 1.9], [48, 46, 2.2]],
    trees: [[40, 74], [44, 62], [36, 86], [50, 32], [30, 96], [49, 56]] },
  { id: 'dogleg', name: 'Wooded dogleg', par: 4, width: 60, height: 104, tee: [16, 96],
    idea: 'Trees guard the inside of the corner. Play to the elbow, or cut it and risk the woods.',
    fairway: [[[16, 80, 5], [17, 60, 6], [22, 46, 6], [34, 34, 6], [44, 23, 5]]], green: [[47, 14, 4]], bunkers: [[12, 42, 2.2], [39, 11.5, 1.8], [54, 20, 1.7]],
    trees: [[29, 56], [33, 52], [30, 64], [38, 46], [36, 58], [28, 72], [42, 40], [40, 53]] },
  { id: 'split', name: 'Split fairway', par: 4, width: 60, height: 112, tee: [30, 104],
    idea: 'Two fairways round a spine of sand: wide and longer on the left, narrow and shorter on the right.',
    fairway: [[[28, 90, 4], [16, 72, 5], [15, 54, 5], [21, 36, 5], [29, 22, 5]], [[32, 90, 4], [42, 72, 3.6], [43, 54, 3.6], [38, 38, 3.6], [31, 22, 4]]],
    green: [[30, 15, 4]], bunkers: [[29.5, 70, 2.5], [30, 59, 2.5], [30, 48, 2.3], [21.5, 14, 1.8], [38.5, 14, 1.8]],
    trees: [[7, 84], [8, 40], [52, 84], [52, 42], [12, 24], [48, 26]] },
  { id: 'bottleneck', name: 'Bottleneck', par: 4, width: 46, height: 110, tee: [23, 102],
    idea: 'The fairway pinches between bunkers where the long drives land. Lay up short or thread the needle.',
    fairway: [[[23, 87, 6], [23, 71, 5.5], [23, 57, 3], [23, 44, 3], [23, 33, 6], [23, 21, 5]]], green: [[23, 14, 4]],
    bunkers: [[16, 57, 2.4], [30, 54, 2.4], [16, 45, 2.2], [30, 42, 2.2], [31, 12, 1.8]],
    trees: [[8, 76], [38, 74], [9, 32], [38, 30], [8, 52], [38, 60]] },
  { id: 'burn', name: 'Creek in front', par: 4, width: 48, height: 114, tee: [24, 106],
    idea: 'A generous drive, then a creek just short of the green asks for an exact approach.',
    fairway: [[[24, 91, 5], [27, 72, 6], [25, 54, 6], [24, 38, 5]], [[24, 19, 5]]], creeks: [[[5, 30, 2.6], [16, 28, 2.6], [30, 28.5, 2.6], [43, 26, 2.6]]],
    green: [[24, 15, 4]], bunkers: [[33, 13, 1.8], [15, 13, 1.8], [36, 72, 2]],
    trees: [[9, 80], [40, 90], [10, 58], [40, 52], [8, 42], [39, 40]] },
  { id: 'double-dogleg', name: 'Double dogleg', par: 5, width: 64, height: 150, tee: [16, 142],
    idea: 'Two bends, three considered shots. Each corner can be shortened, and each has something waiting.',
    fairway: [[[16, 127, 6], [18, 108, 6], [30, 92, 6], [44, 78, 6], [47, 60, 6], [40, 44, 6], [28, 32, 5], [24, 22, 5]]], green: [[23, 14, 4]],
    bunkers: [[28.5, 109, 2.2], [57, 62, 2.1], [36, 57, 2.2], [32, 14, 1.8], [14, 15, 1.8]],
    trees: [[34, 104], [38, 100], [10, 96], [30, 64], [26, 50], [56, 44], [50, 92], [12, 34]] },
  { id: 'lakeside', name: 'Lakeside five', par: 5, width: 60, height: 146, tee: [40, 138],
    idea: 'A lake runs the length of the left side. The brave line hugs it to reach the green in two.',
    lakes: [[[12, 104, 7], [14, 84, 9], [16, 64, 10], [18, 46, 9], [14, 34, 7]]],
    fairway: [[[40, 123, 6], [37, 102, 6], [34, 84, 6], [36, 64, 6], [37, 46, 6], [33, 31, 5], [27, 21, 5]]], green: [[25, 14, 4]],
    bunkers: [[46.5, 84, 2.2], [48.5, 52, 2.2], [34, 13, 1.8]],
    trees: [[52, 112], [51, 96], [52, 70], [50, 36], [44, 24], [14, 122], [22, 120]] },
];

/** Stops of a stroke, close enough together to look like one shape. */
export function strokeDabs(s: readonly Dab[]): Dab[] {
  const out: Dab[] = [s[0]!];
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1]!, b = s[i]!, n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (Math.min(a[2], b[2]) * 0.5)));
    for (let k = 1; k <= n; k++) { const t = k / n; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]); }
  }
  return out;
}

export function greenCentre(t: HoleTemplate): { x: number; y: number; r: number } {
  const n = t.green.length;
  return { x: t.green.reduce((s, d) => s + d[0], 0) / n, y: t.green.reduce((s, d) => s + d[1], 0) / n, r: Math.min(...t.green.map(d => d[2])) };
}

const S_FAIRWAY = 0, S_ROUGH = 1, S_GREEN = 3, S_WATER = 6, S_BUNKER = 0xb;

/** Fill an empty hole of the template's size. 'tree' is the scenery course's own tree record. */
export function applyTemplate(hole: Hole, t: HoleTemplate, words: TemplateWords, painter: TemplatePainter, tree: { asset: string; type: number; flags: number }): Hole {
  if (hole.width !== t.width || hole.height !== t.height) throw new Error('the hole does not have the template\'s size');
  const { width: w, height: h } = hole, T = hole.terrain;
  const inner: [number, number][] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const edge = x < 2 || y < 2 || x >= w - 2 || y >= h - 2, out = x < 4 || y < 3 || x >= w - 4 || y >= h - 3;
    T[y * w + x] = edge ? 0 : out ? words.out : words.rough;
    if (!out) inner.push([x, y]);
  }
  const write = (k: number, v: number) => { T[k] = v; };
  const paint = (strokes: readonly (readonly Dab[])[] | undefined, cls: number) => { for (const s of strokes ?? []) for (const d of strokeDabs(s)) painter.dab(hole, d[0], d[1], d[2], cls, write); };
  painter.cells(hole, inner, S_ROUGH, write);
  paint(t.lakes, S_WATER);
  paint([[[t.tee[0], t.tee[1], 2.5]]], S_FAIRWAY);
  paint(t.fairway, S_FAIRWAY);
  paint(t.creeks, S_WATER);
  paint([t.green], S_GREEN);
  paint(t.bunkers?.map(b => [b]), S_BUNKER);
  const g = greenCentre(t);
  placeMarkers(hole, { x: t.tee[0], y: t.tee[1] }, g, g.r);
  // the game needs trees in order of y
  const trees = [...t.trees ?? []].sort((a, b) => a[1] - b[1]).map(([x, y]): HoleObject => ({ ...tree, x: Math.round(x * UNITS_PER_CELL), y: Math.round(y * UNITS_PER_CELL) }));
  hole.objects.push(...trees);
  hole.par = t.par; hole.name = t.name; hole.notes = t.idea;
  return hole;
}

/** Plain colour sketch of a template (no game graphics). */
export function drawTemplate(g: CanvasRenderingContext2D, t: HoleTemplate, size: number): void {
  const s = Math.min(size / t.width, size / t.height), ox = (g.canvas.width - t.width * s) / 2, oy = (g.canvas.height - t.height * s) / 2;
  const dabs = (list: readonly Dab[], c: string) => { g.fillStyle = c; for (const [x, y, r] of list) { g.beginPath(); g.arc(ox + x * s, oy + y * s, r * s, 0, Math.PI * 2); g.fill(); } };
  g.fillStyle = '#1f4d24'; g.fillRect(ox, oy, t.width * s, t.height * s);
  for (const l of t.lakes ?? []) dabs(strokeDabs(l), '#2f6fc4');
  for (const l of t.fairway) dabs(strokeDabs(l), '#3f9b3f');
  for (const l of t.creeks ?? []) dabs(strokeDabs(l), '#2f6fc4');
  dabs(strokeDabs(t.green), '#8fe08f');
  dabs(t.bunkers ?? [], '#e3d18c');
  dabs((t.trees ?? []).map(([x, y]) => [x, y, 1.6] as const), '#0f3015');
  dabs([[t.tee[0], t.tee[1], 1.6]], '#ffffff');
}

/**
 * Minimap strip colours learned from the user's original strips: every original hole strip is laid
 * over its hole map (20 map units per pixel, map origin at the frame origin) and the colour index the
 * game drew most often for each surface (fairway, rough, green, water, bunker, cart path, ...), for
 * the tree positions and just outside the bottom/right edge (drop shadow) is taken. Surfaces never
 * seen fall back to the palette entry nearest a neutral prototype colour.
 */
import type { P1Image } from '../rom/p1';
import type { RGB } from '../gfx/neocolor';
import { readCourse } from '../course/directory';
import { parseFrame } from '../gfx/frame';
import { cellSurface } from '../gfx/surface';
import { frameToIndexed } from '../artgen/frame-build';
import { styleFromPalette, type MapStyle } from '../artgen/pictures';
import { TREE_TYPES } from '../artgen/hole-colors';
import { identityFrames } from './tables';

export interface StripStats { surface: Map<number, Map<number, number>>; tree: Map<number, number>; shadow: Map<number, number> }

function bump(m: Map<number, number>, k: number, n = 1): void { m.set(k, (m.get(k) ?? 0) + n); }
function top(m: Map<number, number> | undefined, minShare = 0): number | undefined {
  if (!m) return undefined;
  let best: number | undefined, bv = 0, tot = 0;
  for (const [k, v] of m) { tot += v; if (v > bv) { bv = v; best = k; } }
  return best !== undefined && bv >= minShare * tot ? best : undefined;
}

/** Count colour indices per surface over the original strips of all four courses. */
export function stripStats(orig: P1Image, c1: Uint8Array, c2: Uint8Array): StripStats {
  const st: StripStats = { surface: new Map(), tree: new Map(), shadow: new Map() };
  for (let c = 0; c < 4; c++) {
    const holes = readCourse(orig, c).holes;
    const frames = identityFrames(orig, c);
    for (let h = 1; h <= 18; h++) {
      const hole = holes[h - 1]!, f = frames.find(x => x.key === 'strip/' + h);
      if (!f?.frame) continue;
      let img, ox, oy;
      try { ({ img, ox, oy } = frameToIndexed(parseFrame(orig, f.frame), c1, c2)); } catch { continue; }
      const W = img.width, at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= img.height ? 0 : img.px[y * W + x]!);
      for (let py = 0; py < img.height; py++) for (let px = 0; px < W; px++) {
        const v = at(px, py); if (!v) continue;
        // just outside the shape on the bottom/right: the drop shadow
        if (!at(px + 1, py + 2) && !at(px + 2, py + 2) && at(px - 1, py - 1)) { const below = at(px, py + 1); if (!below) bump(st.shadow, v); }
        const mx = Math.floor((px - ox + 0.5) * 20 / 16), my = Math.floor((py - oy + 0.5) * 20 / 16);
        if (mx < 0 || my < 0 || mx >= hole.width || my >= hole.height) continue;
        let m = st.surface.get(cellSurface(orig, hole.map[mx * hole.height + my]!));
        if (!m) st.surface.set(cellSurface(orig, hole.map[mx * hole.height + my]!), m = new Map());
        bump(m, v);
      }
      for (const o of hole.objects) if (TREE_TYPES.has(o.type)) bump(st.tree, at(Math.round(o.x / 20 + ox), Math.round(o.y / 20 + oy)));
    }
  }
  return st;
}

/** The strip style for a palette, from the original strips' statistics. */
export function learnStripStyle(orig: P1Image, c1: Uint8Array, c2: Uint8Array, pal: readonly RGB[]): MapStyle {
  const base = styleFromPalette(pal);
  const st = stripStats(orig, c1, c2);
  const surface = { ...base.surface };
  for (const [s, m] of st.surface) {
    m.delete(0);
    const k = top(m, 0.25);
    if (k !== undefined && pal[k]) surface[s] = pal[k]!;
  }
  st.tree.delete(0);
  const t = top(st.tree);
  // the tree dot must stand out from the ground under it
  const dark = t !== undefined && pal[t] && pal[t] !== surface[0] && pal[t] !== surface[1] ? pal[t]! : base.tree.dark;
  const sh = top(st.shadow);
  return { ...base, surface, other: surface[5] ?? base.other, tree: { dark, light: base.tree.light }, ...(sh !== undefined && pal[sh] ? { shadow: pal[sh]! } : {}) };
}

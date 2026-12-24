/** Plane geometry for the hole randomizer. Units: map cells (16 map units, 4 yards). */
import { dsin, dcos } from '../artgen/detmath';

export interface Pt { x: number; y: number }
export interface Disc { x: number; y: number; r: number }

export const dist = (a: Pt, b: Pt): number => Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
export const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** Point at len from p; angle in degrees from straight ahead (+y), positive to the right. */
export function ahead(p: Pt, angle: number, len: number): Pt {
  const a = angle * Math.PI / 180;
  return { x: p.x + dsin(a) * len, y: p.y + dcos(a) * len };
}

/** Catmull-Rom curve through the points, resampled about every step cells. */
export function curve(pts: readonly Pt[], step = 0.5): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const p1 = pts[i]!, p2 = pts[i + 1]!;
    const p0 = pts[i - 1] ?? { x: 2 * p1.x - p2.x, y: 2 * p1.y - p2.y }, p3 = pts[i + 2] ?? { x: 2 * p2.x - p1.x, y: 2 * p2.y - p1.y };
    const n = Math.max(1, Math.round(dist(p1, p2) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) });
    }
  }
  if (pts.length) out.push({ ...pts[pts.length - 1]! });
  return out;
}

/** The curve moved sideways by d cells (positive = right of the direction of play). */
export function offset(c: readonly Pt[], d: number | ((i: number) => number)): Pt[] {
  return c.map((p, i) => {
    const a = c[Math.max(0, i - 2)]!, b = c[Math.min(c.length - 1, i + 2)]!;
    const l = dist(a, b) || 1, o = typeof d === 'number' ? d : d(i);
    return { x: p.x + ((b.y - a.y) / l) * o, y: p.y - ((b.x - a.x) / l) * o };
  });
}

export function nearest(c: readonly Pt[], p: Pt): Pt {
  let best = c[0]!, bd = Infinity;
  for (const q of c) { const d = dist(p, q); if (d < bd) { bd = d; best = q; } }
  return { ...best };
}

/** Distance from p to the segment a-b, and the distance along it of the foot point. */
export function toSegment(p: Pt, a: Pt, b: Pt): { d: number; along: number } {
  const l = dist(a, b) || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (l * l)));
  return { d: dist(p, lerp(a, b, t)), along: t * l };
}

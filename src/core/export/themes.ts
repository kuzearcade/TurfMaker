/**
 * Round themes from any course, per slot or per hole, and mixed tree types.
 * See docs/format/themes.md and docs/format/patches.md.
 */
import type { P1Image } from '../rom/p1';
import type { FreeSpaceAllocator } from '../rom/alloc';
import type { Hole as CoreHole } from '../course';
import {
  readHoleBands, readCliffRecords, readWaterfallHoles, HOLE_BAND_CAPACITY, CLIFF_CAPACITY, WATERFALL_CAPACITY,
  writeCourseObstacleType,
} from '../course/special';
import {
  THEME_TABLE_SIZE, identityThemeTable, buildThemeCode, checkThemeSites, themeCodeSize,
  buildTreeHook, checkTreeSite, TREE_SHAPE, canopy,
} from '../patches';

/** Theme choices for one slot. Course numbers: 0 USA, 1 Germany, 2 Japan, 3 Australia. */
export interface SlotTheme {
  /** Round scenery (backdrop band/sky/horizon, golfer-scene and shot-result backdrops): one course, or 18 (per hole). */
  visual?: number | number[];
  /** Music/sound command sent at every shot setup: one course, or 18 (per hole). */
  music?: number | number[];
  /** Course voice line on the scorecard (0x77662). Per slot only. */
  voice?: number;
  /** Clubhouse / ranking scenery and picture (0x78B50, 0x78B60, 0x78BA8, 0x78BC8). Per slot only. */
  clubhouse?: number;
  /** Scorecard background photo and panel palette (0x775E2, 0x775F2, 0x77602, 0x77570). Per slot only. */
  scorecard?: number;
  /**
   * Custom theme panoramas (user:/pack: refs of 'backdrop' theme assets), one per hole (index 0 = hole 1);
   * null/undefined = the hole shows the band of its visual course. Written by src/core/themes-custom.
   */
  backdrop?: (string | null | undefined)[];
}

export interface ThemeIssue { level: 'error' | 'warning'; slot?: number; code: string; message: string }
export interface ThemeAssignment { slot: number; holes: CoreHole[]; theme?: SlotTheme; obstacleType?: number }

/** Per-slot tables copied entry by entry from the chosen course (no code patch needed). */
export const SLOT_THEME_TABLES: Readonly<Record<'voice' | 'clubhouse' | 'scorecard', readonly { addr: number; size: 2 | 4 }[]>> = {
  voice: [{ addr: 0x77662, size: 2 }],
  clubhouse: [{ addr: 0x78b50, size: 4 }, { addr: 0x78b60, size: 4 }, { addr: 0x78ba8, size: 4 }, { addr: 0x78bc8, size: 2 }],
  scorecard: [{ addr: 0x775e2, size: 4 }, { addr: 0x775f2, size: 4 }, { addr: 0x77602, size: 4 }, { addr: 0x77570, size: 2 }],
};

const TREE_TYPES = Object.keys(TREE_SHAPE).map(Number);

function themeRow(v: number | number[] | undefined, slot: number, what: string, issues: ThemeIssue[]): Uint8Array | undefined {
  if (v === undefined) return undefined;
  const per = Array.isArray(v) ? v : Array(18).fill(v);
  if (per.length !== 18 || per.some(x => !Number.isInteger(x) || x < 0 || x > 3)) {
    issues.push({ level: 'error', slot, code: 'theme-' + what, message: 'slot ' + slot + ': ' + what + ' theme must be a course 0-3 or 18 of them' });
    return undefined;
  }
  const row = new Uint8Array(32).fill(per[0]!);   // hole 0 and 19..31 behave like hole 1
  per.forEach((c, i) => { row[i + 1] = c; });
  return row;
}

/** Count trees by type in a set of holes. */
export function treeTypeCounts(holes: CoreHole[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const h of holes) for (const o of h.objects) if (TREE_TYPES.includes(o.type)) m.set(o.type, (m.get(o.type) ?? 0) + 1);
  return m;
}

/**
 * Apply themes and the tree patch to `image` (built from the original `base`). Allocates code/tables
 * from `pool`. Returns issues; writes nothing that is not needed (an export with no theme choices and
 * no mixed trees stays free of patches).
 */
export function applyThemes(base: P1Image, image: P1Image, assignments: ThemeAssignment[], pool: FreeSpaceAllocator): { issues: ThemeIssue[]; patches: string[]; visual: Uint8Array } {
  const issues: ThemeIssue[] = [];
  const patches: string[] = [];
  const visual = identityThemeTable(), music = identityThemeTable();
  const result = (issues: ThemeIssue[], patches: string[]) => ({ issues, patches, visual });
  for (const a of assignments) {
    const t = a.theme; if (!t) continue;
    const v = themeRow(t.visual, a.slot, 'visual', issues); if (v) visual.set(v, a.slot * 32);
    const m = themeRow(t.music, a.slot, 'music', issues); if (m) music.set(m, a.slot * 32);
    for (const key of ['voice', 'clubhouse', 'scorecard'] as const) {
      const src = t[key]; if (src === undefined) continue;
      if (!Number.isInteger(src) || src < 0 || src > 3) { issues.push({ level: 'error', slot: a.slot, code: 'theme-' + key, message: 'slot ' + a.slot + ': ' + key + ' must be a course 0-3' }); continue; }
      for (const tb of SLOT_THEME_TABLES[key]) {
        const from = tb.addr + tb.size * src, to = tb.addr + tb.size * a.slot;
        if (tb.size === 4) image.w32(to, base.u32(from)); else image.w16(to, base.u16(from));
      }
    }
  }
  if (issues.some(i => i.level === 'error')) return result(issues, patches);
  const ident = identityThemeTable();
  const needVisual = visual.some((x, i) => x !== ident[i]);
  const needMusic = music.some((x, i) => x !== ident[i]);
  if (needVisual || needMusic) {
    try { checkThemeSites(base, needMusic); } catch (e) { issues.push({ level: 'error', code: 'theme-site', message: (e as Error).message }); return result(issues, patches); }
    const size = themeCodeSize(needMusic);
    const addr = pool.tryAlloc(size, 2, 'theme patch');
    if (addr === undefined) { issues.push({ level: 'error', code: 'theme-space', message: 'no free ROM space for the theme patch (' + size + ' bytes)' }); return result(issues, patches); }
    const code = buildThemeCode(addr, visual, needMusic ? music : undefined);
    image.write(addr, code.bytes);
    for (const s of code.sites) image.write(s.addr, s.bytes);
    patches.push('theme routines + tables at 0x' + addr.toString(16) + ' (' + code.bytes.length + ' bytes); sites ' + code.sites.map(s => '0x' + s.addr.toString(16)).join(', '));
  }
  // mixed tree types
  let mixed = false;
  for (const a of assignments) {
    const counts = treeTypeCounts(a.holes);
    if (counts.size > 1) {
      mixed = true;
      if (a.obstacleType === undefined) {
        const main = [...counts.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0]![0];
        writeCourseObstacleType(image, a.slot, main);
      }
    }
  }
  if (mixed) {
    try { checkTreeSite(base); } catch (e) { issues.push({ level: 'error', code: 'tree-site', message: (e as Error).message }); return result(issues, patches); }
    const addr = pool.tryAlloc(32, 2, 'tree patch');
    if (addr === undefined) { issues.push({ level: 'error', code: 'tree-space', message: 'no free ROM space for the tree patch' }); return result(issues, patches); }
    const h = buildTreeHook(addr);
    image.write(addr, h.bytes); image.write(h.site.addr, h.site.bytes);
    patches.push('tree collision hook at 0x' + addr.toString(16) + '; site 0x' + h.site.addr.toString(16));
    // canopy over the ball: one frame set per tree type present in the hole
    try { canopy.checkCanopySites(base); } catch (e) { issues.push({ level: 'error', code: 'canopy-site', message: (e as Error).message }); return result(issues, patches); }
    const csize = canopy.canopyCodeSize();
    const caddr = pool.tryAlloc(csize, 2, 'canopy patch');
    if (caddr === undefined) { issues.push({ level: 'error', code: 'canopy-space', message: 'no free ROM space for the canopy patch (' + csize + ' bytes)' }); return result(issues, patches); }
    const c = canopy.buildCanopyHook(caddr);
    image.write(caddr, c.bytes);
    for (const s of c.sites) image.write(s.addr, s.bytes);
    patches.push('canopy routines at 0x' + caddr.toString(16) + ' (' + c.bytes.length + ' bytes); sites ' + c.sites.map(s => '0x' + s.addr.toString(16)).join(', '));
  }
  return result(issues, patches);
}

export interface SharedTableUsage { table: 'water-band' | 'cliff' | 'waterfall'; used: number; capacity: number; bySlot: number[] }

/**
 * How full the three course/hole-keyed tables shared by all four slots will be (kept slots keep their
 * entries; replaced slots bring their own counts). For live display in the editor's export dialog.
 */
export function sharedTableUsage(base: P1Image, replaced: { slot: number; bands: number; cliffs: number; waterfalls: number }[]): SharedTableUsage[] {
  const rs = new Map(replaced.map(r => [r.slot, r]));
  const count = (list: { course: number }[], pick: (r: typeof replaced[number]) => number) => {
    const by = [0, 0, 0, 0];
    for (let s = 0; s < 4; s++) by[s] = rs.has(s) ? pick(rs.get(s)!) : list.filter(e => e.course === s).length;
    return by;
  };
  const b = count(readHoleBands(base), r => r.bands), c = count(readCliffRecords(base), r => r.cliffs), w = count(readWaterfallHoles(base), r => r.waterfalls);
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  return [
    { table: 'water-band', used: sum(b), capacity: HOLE_BAND_CAPACITY, bySlot: b },
    { table: 'cliff', used: sum(c), capacity: CLIFF_CAPACITY, bySlot: c },
    { table: 'waterfall', used: sum(w), capacity: WATERFALL_CAPACITY, bySlot: w },
  ];
}
export { THEME_TABLE_SIZE };

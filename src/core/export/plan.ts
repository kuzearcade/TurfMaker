/**
 * ROM export: place custom (or re-arranged original) courses into any of the four course slots.
 *
 * Free pool = the original spans of every replaced slot + verified fill in the fixed half of P1.
 * Non-replaced slots keep their tables and data byte-identical. Only the course tables reference
 * hole blocks (checked by tests/local/export-scan.local.test.ts), so blocks may move freely.
 */
import type { RomSet } from '../rom/romset';
import type { P1Image } from '../rom/p1';
import { FreeSpaceAllocator, type Range, type UsageReport } from '../rom/alloc';
import type { Hole as CoreHole } from '../course/types';
import {
  readAllCourses, readCourse, setHolePointer, readCourseEntry, writeCourseEntry, HOLES_PER_COURSE, COURSE_TABLE_ENTRIES,
} from '../course/directory';
import type { CourseTableEntry } from '../course/types';
import { parseHole, serializeHole, holeBlockSize } from '../course/hole';
import { validateHole } from '../course/limits';
import {
  readHoleBands, writeHoleBands, HOLE_BAND_CAPACITY, readCliffRecords, writeCliffRecords, CLIFF_CAPACITY,
  readWaterfallHoles, writeWaterfallHoles, WATERFALL_CAPACITY, readContestHoles, writeContestHoles,
  readCourseObstacleType, writeCourseObstacleType, readDemoRounds, writeDemoRounds, DEMO_TEES,
  type HoleBand, type CliffRecord, type CourseHole,
} from '../course/special';
import { FIXED_FILL_RANGES } from './fill-ranges';
import { applyThemes, treeTypeCounts, type SlotTheme } from './themes';
import { applyHardcoded, type SlotHardcoded } from './hardcoded';
import { applyCustomObjects, type CustomRecord, type CustomObjectsReport } from '../customassets/objects';
import { applyCustomTerrain, type CustomTerrainPlan } from '../customassets/terrain';
import type { UserAsset } from '../model/asset';
import type { RgbaImage } from '../gfx/image';
import { applyCustomThemes, type CustomThemesReport } from '../themes-custom/apply';

/** Per-slot settings for the small course/hole-keyed tables. Hole numbers are 1..18. */
export interface SlotSpecials {
  /** Sunken water-crossing bands. */
  bands: { hole: number; yLo: number; yHi: number }[];
  /** Cliff/hole-map art records (pointers into existing art). */
  cliffs: { hole: number; stampList: number; paletteStream: number }[];
  /** Holes that play the waterfall sound. */
  waterfalls: number[];
  /** 4 signed bytes: +n longest drive on hole n, -n nearest pin on hole n, 0 none. */
  contest: number[];
  /** Tree/obstacle type written to the per-course table 0x5A194 (undefined: inferred from the holes). */
  obstacleType?: number;
}

export interface SlotAssignment {
  slot: number;           // 0 USA, 1 Germany, 2 Japan, 3 Australia
  holes: CoreHole[];      // 18 holes, index 0 = hole 1
  specials?: SlotSpecials; // default: no bands/cliffs/waterfalls, contest holes kept from the slot
  /** Original course these holes were copied from, if any (lets demo rounds follow them). */
  origin?: number;
  /**
   * Presentation fields of the 19 course-table entries (hole preview frames and their screen positions:
   * the top-right hole map with its yardage/par artwork). holePtr is ignored. When omitted the slot keeps
   * its own, which then shows the OLD course's hole maps (until generated artwork exists, Phase 5b).
   */
  presentation?: Omit<CourseTableEntry, 'holePtr'>[];
  /** Round themes from any course (per slot or per hole); see ./themes.ts. Optional. */
  theme?: SlotTheme;
  /** Opt-ins for hole behaviour hard-coded in the game (default: follows identical original holes); see ./hardcoded.ts. */
  hardcoded?: SlotHardcoded;
}

export interface ExportIssue { level: 'error' | 'warning'; slot?: number; hole?: number; code: string; message: string }

export interface Placement { slot: number; hole: number; addr: number; size: number }

export interface ExportReport {
  ok: boolean;
  issues: ExportIssue[];
  placements: Placement[];
  pool: UsageReport;
  replacedSlots: number[];
  /** Custom objects written (only when some hole uses one). */
  custom?: CustomObjectsReport;
  /** Custom terrain textures written (only when a plan with textures was given). */
  customTerrain?: { textures: number; tiles: number; remaining: Record<number, number> };
  /** Custom theme panoramas written (only when some hole uses one). */
  customThemes?: CustomThemesReport;
  /** Code patches written (themes, trees, canopy, hole flags, voices). */
  patches?: string[];
}

export interface ExportOptions {
  /** Override the fill ranges (tests). */
  fillRanges?: readonly { start: number; end: number; value: number }[];
  /** User/pack assets referenced by custom object records (HoleObject.custom) and custom themes (SlotTheme.backdrop). Stored once per export. */
  customAssets?: ReadonlyMap<string, UserAsset>;
  /**
   * Custom terrain textures (src/core/customassets/terrain.ts planCustomTerrain). The holes must already
   * have been bridged with its terrainResolver; the export writes the texture tiles into C1/C2.
   */
  customTerrain?: CustomTerrainPlan;
  /** PNG decoder override for custom assets (tests / browser fast path). */
  decodeImage?: (b64: string) => RgbaImage;
}

export class ExportError extends Error {
  constructor(readonly report: ExportReport) {
    super(report.issues.filter(i => i.level === 'error').map(i => i.message).join('; '));
  }
}

const TREE_TYPES = [4, 5, 0x0a];

/** Read a slot's special-table entries from an image (used to carry them along with original holes). */
export function readSlotSpecials(p1: P1Image, course: number): SlotSpecials {
  return {
    bands: readHoleBands(p1).filter(b => b.course === course).map(b => ({ hole: b.hole, yLo: b.yLo, yHi: b.yHi })),
    cliffs: readCliffRecords(p1).filter(c => c.course === course).map(c => ({ hole: c.hole, stampList: c.stampList, paletteStream: c.paletteStream })),
    waterfalls: readWaterfallHoles(p1).filter(w => w.course === course).map(w => w.hole),
    contest: readContestHoles(p1, course),
    obstacleType: readCourseObstacleType(p1, course),
  };
}

/** Infer the tree type used by a set of holes (undefined when none or mixed). */
export function inferTreeType(holes: CoreHole[]): { type?: number; mixed: boolean } {
  const seen = new Set<number>();
  for (const h of holes) for (const o of h.objects) if (TREE_TYPES.includes(o.type)) seen.add(o.type);
  if (seen.size === 1) return { type: [...seen][0], mixed: false };
  return { mixed: seen.size > 1 };
}

/** Check fill ranges against the actual bytes; returns usable ranges (each shrunk to its verified prefix). */
export function verifiedFillRanges(p1: P1Image, ranges: readonly { start: number; end: number; value: number }[], issues: ExportIssue[]): Range[] {
  const out: Range[] = [];
  for (const r of ranges) {
    let a = r.start;
    while (a < r.end && p1.u8(a) === r.value) a++;
    if (a < r.end) issues.push({ level: 'warning', code: 'fill-changed', message: 'free space at 0x' + r.start.toString(16) + ' is not all fill in this ROM; using ' + (a - r.start) + ' of ' + (r.end - r.start) + ' bytes' });
    if (a > r.start) out.push({ start: r.start, end: a });
  }
  return out;
}

/** Validate assignments without touching the ROM. */
export function validateAssignments(assignments: SlotAssignment[]): ExportIssue[] {
  const issues: ExportIssue[] = [];
  const seen = new Set<number>();
  for (const a of assignments) {
    if (!Number.isInteger(a.slot) || a.slot < 0 || a.slot > 3) { issues.push({ level: 'error', code: 'slot', message: 'slot must be 0..3' }); continue; }
    if (seen.has(a.slot)) issues.push({ level: 'error', slot: a.slot, code: 'slot-twice', message: 'slot ' + a.slot + ' is assigned twice' });
    seen.add(a.slot);
    if (a.holes.length !== HOLES_PER_COURSE) issues.push({ level: 'error', slot: a.slot, code: 'hole-count', message: 'slot ' + a.slot + ': a course needs 18 holes, got ' + a.holes.length });
    // the canopy patch (installed when any slot mixes tree types) removes the 20-tree halt
    const canopyPatched = assignments.some(x => treeTypeCounts(x.holes).size > 1);
    a.holes.forEach((h, i) => {
      for (const v of validateHole(h, { canopyPatched })) issues.push({ ...v, slot: a.slot, hole: i + 1, message: 'slot ' + a.slot + ' hole ' + (i + 1) + ': ' + v.message });
    });
    const s = a.specials;
    if (s) {
      const badHole = (n: number) => !Number.isInteger(n) || n < 1 || n > 18;
      if (s.bands.some(b => badHole(b.hole)) || s.cliffs.some(c => badHole(c.hole)) || s.waterfalls.some(badHole))
        issues.push({ level: 'error', slot: a.slot, code: 'special-hole', message: 'slot ' + a.slot + ': special table entry with a hole number outside 1..18' });
      if (s.contest.length !== 4 || s.contest.some(h => !Number.isInteger(h) || h < -18 || h > 18))
        issues.push({ level: 'error', slot: a.slot, code: 'contest', message: 'slot ' + a.slot + ': contest holes must be 4 values in -18..18' });
    }
  }
  return issues;
}

function rebuildKeyed<T extends { course: number }>(orig: T[], replaced: Set<number>, add: T[], cap: number, what: string, issues: ExportIssue[]): T[] | undefined {
  const list = [...orig.filter(e => !replaced.has(e.course)), ...add];
  if (list.length > cap) { issues.push({ level: 'error', code: 'capacity-' + what, message: 'the ' + what + ' table holds at most ' + cap + ' entries across all four courses; this export needs ' + list.length }); return undefined; }
  return list;
}

/**
 * Build a new P1 image with the assignments applied. Starts from the ORIGINAL P1 of the ROM set.
 * Never throws for user errors: check report.ok.
 */
export function planExport(rom: RomSet, assignments: SlotAssignment[], opts: ExportOptions = {}): { image: P1Image; report: ExportReport; files?: Map<'200-c1.c1' | '200-c2.c2', Uint8Array> } {
  const base = rom.originalP1();
  const image = base.clone();
  const issues = validateAssignments(assignments);
  const placements: Placement[] = [];
  const replaced = new Set(assignments.map(a => a.slot));
  const replacedSlots = [...replaced].sort();
  const pool = new FreeSpaceAllocator(verifiedFillRanges(base, opts.fillRanges ?? FIXED_FILL_RANGES, issues));
  const fail = () => ({ image, report: { ok: false, issues, placements, pool: pool.report(), replacedSlots } });
  if (issues.some(i => i.level === 'error')) return fail();
  if (assignments.length === 0) return { image, report: { ok: true, issues, placements, pool: pool.report(), replacedSlots } };

  // 1. free the spans of replaced slots (cleared to zero so no stale course data stays behind)
  const original = readAllCourses(base);
  for (const s of replacedSlots) {
    const span = original[s]!.span;
    pool.addRange(span);
    for (let a = span.start; a < span.end; a++) image.w8(a, 0);
  }

  // 2. place blocks: biggest first gives the best packing; first fit lowest address
  const jobs = assignments.flatMap(a => a.holes.map((h, i) => ({ slot: a.slot, hole: i + 1, h, size: holeBlockSize(h) })));
  jobs.sort((x, y) => y.size - x.size || x.slot - y.slot || x.hole - y.hole);
  for (const j of jobs) {
    const addr = pool.tryAlloc(j.size, 2, 'slot ' + j.slot + ' hole ' + j.hole);
    if (addr === undefined) {
      issues.push({ level: 'error', slot: j.slot, hole: j.hole, code: 'no-space', message: 'not enough free ROM space for slot ' + j.slot + ' hole ' + j.hole + ' (' + j.size + ' bytes; largest free block ' + pool.largestFree() + ')' });
      continue;
    }
    image.write(addr, serializeHole(j.h, addr));
    setHolePointer(image, j.slot, j.hole, addr);
    placements.push({ slot: j.slot, hole: j.hole, addr, size: j.size });
  }
  if (issues.some(i => i.level === 'error')) return fail();
  placements.sort((x, y) => x.slot - y.slot || x.hole - y.hole);

  // 2b. presentation fields of the course table (hole preview art)
  for (const a of assignments) {
    if (!a.presentation) {
      issues.push({ level: 'warning', slot: a.slot, code: 'preview-art', message: 'slot ' + a.slot + ': the hole preview maps and yardage/par pictures still show the original course (generated artwork is not available yet)' });
      continue;
    }
    if (a.presentation.length !== COURSE_TABLE_ENTRIES) { issues.push({ level: 'error', slot: a.slot, code: 'presentation', message: 'slot ' + a.slot + ': presentation needs 19 entries' }); continue; }
    a.presentation.forEach((e, i) => writeCourseEntry(image, a.slot, i, { ...e, holePtr: readCourseEntry(image, a.slot, i).holePtr }));
  }
  if (issues.some(i => i.level === 'error')) return fail();

  // 3. course/hole-keyed tables
  const addBands: HoleBand[] = [], addCliffs: CliffRecord[] = [], addFalls: CourseHole[] = [];
  for (const a of assignments) {
    const s = a.specials;
    if (s) {
      for (const b of s.bands) addBands.push({ course: a.slot, hole: b.hole, yLo: b.yLo, yHi: b.yHi });
      for (const c of s.cliffs) addCliffs.push({ course: a.slot, hole: c.hole, stampList: c.stampList, paletteStream: c.paletteStream });
      for (const w of s.waterfalls) addFalls.push({ course: a.slot, hole: w });
      writeContestHoles(image, a.slot, s.contest);
    }
    const tree = inferTreeType(a.holes);
    const obstacle = s?.obstacleType ?? tree.type;
    if (obstacle !== undefined) writeCourseObstacleType(image, a.slot, obstacle);
  }
  const bands = rebuildKeyed(readHoleBands(base), replaced, addBands, HOLE_BAND_CAPACITY, 'water-band', issues);
  const cliffs = rebuildKeyed(readCliffRecords(base), replaced, addCliffs, CLIFF_CAPACITY, 'cliff', issues);
  const falls = rebuildKeyed(readWaterfallHoles(base), replaced, addFalls, WATERFALL_CAPACITY, 'waterfall', issues);
  if (!bands || !cliffs || !falls) return fail();
  writeHoleBands(image, bands);
  writeCliffRecords(image, cliffs);
  writeWaterfallHoles(image, falls);

  // 3b. themes from any course and the mixed-tree collision patch (only written when needed)
  const th = applyThemes(base, image, assignments.map(a => ({ slot: a.slot, holes: a.holes, theme: a.theme, obstacleType: a.specials?.obstacleType })), pool);
  for (const i of th.issues) issues.push(i);
  if (issues.some(i => i.level === 'error')) return fail();
  const hcr = applyHardcoded(base, image, assignments, pool);
  for (const i of hcr.issues) issues.push(i);
  if (issues.some(i => i.level === 'error')) return fail();
  const patches = [...th.patches, ...hcr.patches];

  // 3c. custom (user-made) objects: tiles into C1/C2 copies, frames/palettes/table/hooks into P1
  const records: CustomRecord[] = [];
  for (const pl of placements) {
    const a = assignments.find(x => x.slot === pl.slot)!;
    const h = a.holes[pl.hole - 1]!;
    const objAddr = parseHole(image, pl.addr).layout.objects;
    h.objects.forEach((o, index) => { if (o.custom) records.push({ slot: pl.slot, hole: pl.hole, index, record: objAddr + 6 * index, asset: o.custom }); });
  }
  let files: Map<'200-c1.c1' | '200-c2.c2', Uint8Array> | undefined;
  let custom: CustomObjectsReport | undefined;
  if (records.length) {
    const c1 = rom.current('200-c1.c1').slice(), c2 = rom.current('200-c2.c2').slice();
    custom = applyCustomObjects(base, image, c1, c2, records, opts.customAssets ?? new Map(), pool, opts.decodeImage ? { decode: opts.decodeImage } : {});
    for (const i of custom.issues) issues.push(i);
    if (issues.some(i => i.level === 'error')) return { ...fail(), report: { ...fail().report, custom } };
    files = new Map([['200-c1.c1', c1], ['200-c2.c2', c2]]);
  }
  let customTerrain: ExportReport['customTerrain'];
  if (opts.customTerrain?.textures.size) {
    for (const i of opts.customTerrain.issues) issues.push({ level: i.level, code: i.code, message: i.message });
    if (issues.some(i => i.level === 'error')) return fail();
    const c1 = files?.get('200-c1.c1') ?? rom.current('200-c1.c1').slice(), c2 = files?.get('200-c2.c2') ?? rom.current('200-c2.c2').slice();
    const tiles = applyCustomTerrain(c1, c2, opts.customTerrain);
    files = new Map([['200-c1.c1', c1], ['200-c2.c2', c2]]);
    customTerrain = { textures: opts.customTerrain.textures.size, tiles, remaining: opts.customTerrain.remaining };
  }
  // 3d. custom theme panoramas: tiles after the objects / textures, the band table follows the visual themes
  let customThemes: CustomThemesReport | undefined;
  {
    const custom = new Map<number, string>();
    for (const a of assignments) (a.theme?.backdrop ?? []).forEach((ref, i) => { if (ref && i < 18) custom.set(a.slot * 32 + i + 1, ref); });
    if (custom.size) {
      const c1 = files?.get('200-c1.c1') ?? rom.current('200-c1.c1').slice(), c2 = files?.get('200-c2.c2') ?? rom.current('200-c2.c2').slice();
      customThemes = applyCustomThemes(base, image, c1, c2, th.visual, custom, opts.customAssets ?? new Map(), pool, opts.decodeImage ? { decode: opts.decodeImage } : {});
      for (const i of customThemes.issues) issues.push(i);
      if (issues.some(i => i.level === 'error')) return { ...fail(), report: { ...fail().report, customThemes } };
      files = new Map([['200-c1.c1', c1], ['200-c2.c2', c2]]);
      if (customThemes.patched) patches.push('custom theme band routine + tables (' + customThemes.themes.length + ' theme(s), ' + customThemes.tilesUsed + ' tiles); site 0x63f38');
      if (customThemes.grounds.length) patches.push('ground colours (' + customThemes.grounds.join(', ') + '): flight view sites 0x58498, 0x586d8, 0x7a082, 0x7a0ec; hole intro sites 0x79a9c, 0x79168; hole strip sites 0x5530e, 0x79892; tees 0x618c0, 0x3016, 0x3046; putting greens 0x5924e, 0x6ee54, 0x67dae; trees 0x3100, 0x307c, 0x30b8, 0x678a2, 0x67ca6, 0x6a07a, canopy; lie pictures 0x6d2e0, 0x56a8e; grass tuft 0x6817a; clubhouse picture 0x783b0, 0x78a96, 0x78ab0; reaction screen 0x7b5b8, 0x7b5c4');
    }
  }

  // 4. attract demo rounds that point at a replaced slot
  const demos = readDemoRounds(base);
  const teeWords = demos.map((_, i) => [base.u16(DEMO_TEES + 4 * i), base.u16(DEMO_TEES + 4 * i + 2)] as [number, number]);
  const keptDemo = demos.findIndex(d => !replaced.has(d.course));
  const newDemos = demos.map((d, i) => {
    if (!replaced.has(d.course)) return { d, t: teeWords[i]! };
    const follow = assignments.find(a => a.origin === d.course);
    if (follow) return { d: { course: follow.slot, hole: d.hole }, t: teeWords[i]! };
    if (keptDemo >= 0) return { d: demos[keptDemo]!, t: teeWords[keptDemo]! };
    issues.push({ level: 'warning', code: 'demo', message: 'attract demo ' + (i + 1) + ' now plays a custom hole; its start position is not adapted yet' });
    return { d, t: teeWords[i]! };
  });
  writeDemoRounds(image, newDemos.map(x => x.d));
  newDemos.forEach((x, i) => { image.w16(DEMO_TEES + 4 * i, x.t[0]); image.w16(DEMO_TEES + 4 * i + 2, x.t[1]); });

  // 5. verify: every placed hole parses back to what was intended; untouched slots unchanged
  for (const a of assignments) {
    const course = readCourse(image, a.slot);
    course.holes.forEach((h, i) => {
      const want = serializeHole(a.holes[i]!, course.layouts[i]!.start);
      const got = image.slice(course.layouts[i]!.start, want.length);
      if (!sameBytes(want, got) || course.layouts[i]!.end - course.layouts[i]!.start !== want.length)
        issues.push({ level: 'error', slot: a.slot, hole: i + 1, code: 'verify', message: 'internal check failed for slot ' + a.slot + ' hole ' + (i + 1) });
      void h;
    });
  }
  for (let s = 0; s < 4; s++) if (!replaced.has(s)) {
    const o = original[s]!;
    if (!sameBytes(base.slice(o.span.start, o.span.end - o.span.start), image.slice(o.span.start, o.span.end - o.span.start))
      || !sameBytes(base.slice(o.tableAddr, 19 * 24), image.slice(o.tableAddr, 19 * 24)))
      issues.push({ level: 'error', slot: s, code: 'verify-untouched', message: 'internal check failed: slot ' + s + ' changed although it was not replaced' });
  }
  return { image, report: { ok: !issues.some(i => i.level === 'error'), issues, placements, pool: pool.report(), replacedSlots, ...(custom ? { custom } : {}), ...(customTerrain ? { customTerrain } : {}), ...(customThemes ? { customThemes } : {}), ...(patches.length ? { patches } : {}) }, ...(files ? { files } : {}) };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Plan and, if it succeeds, write the new P1 into the ROM set's working copy. Throws ExportError on failure. */
export function applyExport(rom: RomSet, assignments: SlotAssignment[], opts: ExportOptions = {}): ExportReport {
  const { image, report, files } = planExport(rom, assignments, opts);
  if (!report.ok) throw new ExportError(report);
  rom.p1().bytes.set(image.bytes);
  if (files) for (const [name, bytes] of files) rom.raw(name).set(bytes);
  return report;
}

/** Plan, apply and build the downloadable zip. */
export function exportZip(rom: RomSet, assignments: SlotAssignment[], opts: ExportOptions & { level?: number } = {}): { zip: Uint8Array; report: ExportReport } {
  const report = applyExport(rom, assignments, opts);
  return { zip: rom.exportZip({ level: opts.level }), report };
}

/** Assignment that copies original course 'from' into 'slot' (with its special-table entries). */
export function originalCourseAssignment(p1: P1Image, from: number, slot: number): SlotAssignment {
  const c = readCourse(p1, from);
  const presentation = c.entries.map(({ holePtr: _h, ...rest }) => rest);
  return { slot, holes: c.holes, specials: readSlotSpecials(p1, from), origin: from, presentation };
}

export { parseHole };

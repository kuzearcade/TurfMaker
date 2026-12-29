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
import { buildTileRefIndex } from '../identity/tiles';
import { prepareScenes, applyScenes, type PreparedScene, type ScenesReport } from '../scenes/apply';
import type { SceneKey, SlotScenes } from '../scenes/model';
import { reclaimPictures, originalMaps, CLUB_MAPS, type PictureUse } from '../scenes/reclaim';
import { applyCustomObjects, type CustomRecord, type CustomObjectsReport } from '../customassets/objects';
import { applyCustomTerrain, type CustomTerrainPlan } from '../customassets/terrain';
import type { UserAsset } from '../model/asset';
import type { RgbaImage } from '../gfx/image';
import { applyCustomThemes, spareTilePool, type CustomThemesReport } from '../themes-custom/apply';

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
  /** The course's own full-screen pictures (docs/format/artwork.md, "Scene pictures"). */
  scenes?: SlotScenes;
  /**
   * Original course whose scenery the course intro and best-score screens of this slot will show when it has no
   * picture of its own (the sceneryCourse later passed to applyIdentity). Default: the slot's own.
   */
  introCourse?: number;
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
  /** The courses' own full-screen pictures (only when a slot has one). */
  scenes?: ScenesReport;
  /** Sprite tiles for custom objects, skies and scenes: spare blank ones plus those of original pictures nothing shows any more. */
  tilePool?: { spare: number; reclaimed: number; used: number; free: number; freed: { kind: string; course: number; addr: number }[] };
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
  let pool = new FreeSpaceAllocator(verifiedFillRanges(base, opts.fillRanges ?? FIXED_FILL_RANGES, issues));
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

  // 3c. custom objects, textures, skies and scene pictures share one pool of sprite tiles
  const placed = placeCustomArt(rom, base, image, pool, assignments, placements, th.visual, opts, issues);
  if (issues.some(i => i.level === 'error')) return { ...fail(), report: { ...fail().report, ...placed?.parts } };
  if (placed) {
    image.bytes.set(placed.image.bytes);
    pool = placed.pool;
    patches.push(...placed.patches);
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
  return { image, report: { ok: !issues.some(i => i.level === 'error'), issues, placements, pool: pool.report(), replacedSlots, ...placed?.parts, ...(patches.length ? { patches } : {}) }, ...(placed ? { files: placed.files } : {}) };
}

/** Largest 3D-view scale of custom objects: the first that lets everything fit is used. */
export const OBJECT_SCALES = [4, 2 * Math.SQRT2, 2] as const;
const OUT_OF_ROOM = new Set(['custom-tiles', 'custom-space', 'theme-custom-tiles', 'theme-custom-space', 'scene-tiles', 'scene-space']);

interface PlacedArt {
  image: P1Image;
  pool: FreeSpaceAllocator;
  files: Map<'200-c1.c1' | '200-c2.c2', Uint8Array>;
  patches: string[];
  parts: Pick<ExportReport, 'custom' | 'customTerrain' | 'customThemes' | 'scenes' | 'tilePool'>;
}

/**
 * Run 'attempt' with each scale until one gives no errors. A smaller scale is only tried while every error is a
 * lack of room (sprite tiles, program ROM); when none fits the last attempt is returned, with its errors.
 */
export function firstThatFits<T>(scales: readonly number[], attempt: (scale: number) => { value: T; issues: ExportIssue[] }): { value: T; issues: ExportIssue[]; scale: number; fits: boolean } {
  for (let n = 0; ; n++) {
    const r = attempt(scales[n]!), errors = r.issues.filter(i => i.level === 'error');
    if (!errors.length || n + 1 >= scales.length || !errors.every(i => OUT_OF_ROOM.has(i.code))) return { ...r, scale: scales[n]!, fits: !errors.length };
  }
}

/**
 * Step 3c: custom objects, terrain textures, skies and scene pictures, on copies of the image and the free space.
 * Sprite tiles come from the spare blank tiles and then from the original pictures nothing shows any more. When
 * the custom objects do not fit with everything else, their 3D-view frames are stored smaller. Undefined when the
 * export has none of these; problems go to 'issues'.
 */
function placeCustomArt(rom: RomSet, base: P1Image, image: P1Image, pool: FreeSpaceAllocator, assignments: SlotAssignment[], placements: Placement[],
  visual: Uint8Array, opts: ExportOptions, issues: ExportIssue[]): PlacedArt | undefined {
  const records: CustomRecord[] = [];
  for (const pl of placements) {
    const a = assignments.find(x => x.slot === pl.slot)!;
    const h = a.holes[pl.hole - 1]!;
    const objAddr = parseHole(image, pl.addr).layout.objects;
    h.objects.forEach((o, index) => { if (o.custom) records.push({ slot: pl.slot, hole: pl.hole, index, record: objAddr + 6 * index, asset: o.custom }); });
  }
  const skies = new Map<number, string>();
  for (const a of assignments) (a.theme?.backdrop ?? []).forEach((ref, i) => { if (ref && i < 18) skies.set(a.slot * 32 + i + 1, ref); });
  const decode = opts.decodeImage ? { decode: opts.decodeImage } : {};
  const prepared = prepareScenes(assignments, opts.decodeImage);
  issues.push(...prepared.issues);
  const scenes = prepared.scenes, terrain = opts.customTerrain?.textures.size ? opts.customTerrain : undefined;
  if (!records.length && !skies.size && !scenes.length && !terrain) return undefined;
  if (terrain) {
    for (const i of terrain.issues) issues.push({ level: i.level, code: i.code, message: i.message });
    if (issues.some(i => i.level === 'error')) return undefined;
  }

  const c1 = rom.current('200-c1.c1'), c2 = rom.current('200-c2.c2');
  const shared = records.length + skies.size + scenes.length > 0;
  const idx = shared ? buildTileRefIndex(base) : undefined;
  const reclaimed = idx ? reclaimPictures(base, idx, picturesInUse(base, image, assignments, visual, skies, scenes)) : { tiles: [], maps: [] };
  const r = firstThatFits<PlacedArt>(records.length ? OBJECT_SCALES : OBJECT_SCALES.slice(0, 1), scale => {
    const found: ExportIssue[] = [], failed = () => found.some(i => i.level === 'error');
    const p: PlacedArt = { image: image.clone(), pool: pool.clone(), files: new Map([['200-c1.c1', c1.slice()], ['200-c2.c2', c2.slice()]]), patches: [], parts: {} };
    const w1 = p.files.get('200-c1.c1')!, w2 = p.files.get('200-c2.c2')!;
    for (const m of reclaimed.maps) p.pool.addRange({ start: m.addr, end: m.addr + 4 * m.cells });
    const tiles = idx ? spareTilePool(w1, w2, idx) : undefined, spare = tiles?.capacity ?? 0;
    tiles?.addReserve(reclaimed.tiles);
    if (records.length) {
      p.parts.custom = applyCustomObjects(base, p.image, w1, w2, records, opts.customAssets ?? new Map(), p.pool, { ...decode, tiles: tiles!, teeViewMaxScale: scale });
      found.push(...p.parts.custom.issues);
    }
    if (terrain && !failed()) p.parts.customTerrain = { textures: terrain.textures.size, tiles: applyCustomTerrain(w1, w2, terrain), remaining: terrain.remaining };
    if (skies.size && !failed()) {
      const t = p.parts.customThemes = applyCustomThemes(base, p.image, w1, w2, visual, skies, opts.customAssets ?? new Map(), p.pool,
        { ...decode, tiles: tiles!, ownClubhouse: new Set(scenes.filter(s => s.key === 'scene/clubhouse').map(s => s.slot)) });
      found.push(...t.issues);
      if (t.patched) p.patches.push('custom theme band routine + tables (' + t.themes.length + ' theme(s), ' + t.tilesUsed + ' tiles); site 0x63f38');
      if (t.grounds.length) p.patches.push('ground colours (' + t.grounds.join(', ') + '): flight view sites 0x58498, 0x586d8, 0x7a082, 0x7a0ec; hole intro sites 0x79a9c, 0x79168; hole strip sites 0x5530e, 0x79892; tees 0x618c0, 0x3016, 0x3046; putting greens 0x5924e, 0x6ee54, 0x67dae, 0x6eda0; trees 0x3100, 0x307c, 0x30b8, 0x678a2, 0x67ca6, 0x6a07a, canopy; rock 0x2fb4; lie pictures 0x6d2e0, 0x56a8e; grass tuft 0x6817a; far bank 0x61dd6; clubhouse picture 0x783b0, 0x78a96, 0x78ab0; reaction screen 0x7b5b8, 0x7b5c4');
    }
    if (scenes.length && !failed()) {
      const s = p.parts.scenes = applyScenes(base, p.image, scenes, tiles!, p.pool);
      found.push(...s.issues);
      if (s.pictures.length) p.patches.push('scene pictures (' + s.pictures.map(x => 'slot ' + x.slot + ' ' + x.key.slice(6)).join(', ') + ', ' + s.tilesUsed + ' tiles); tables 0x6b28e, 0x74570, 0x74580; sites 0x73da8, 0x782e6, 0x7839c, 0x7b5a2');
    }
    if (tiles) p.parts.tilePool = { spare, reclaimed: tiles.capacity - spare, used: tiles.written.length, free: tiles.remaining,
      freed: reclaimed.maps.map(m => ({ kind: m.kind, course: m.course, addr: m.addr })) };
    return { value: p, issues: found };
  });
  issues.push(...r.issues);
  if (r.fits && r.scale < OBJECT_SCALES[0]) issues.push({ level: 'warning', code: 'objects-scale', message: 'there is not enough room for the custom objects at full size next to the other custom pictures, so objects close to the golfer in the 3D view are drawn smaller (at most ' + r.scale.toFixed(1) + ' instead of 4 times their size); use fewer or smaller objects, skies or pictures to avoid this' });
  return r.value;
}

/** What the exported game can still show of the original skies, course pictures and reaction backdrops. */
function picturesInUse(base: P1Image, image: P1Image, assignments: SlotAssignment[], visual: Uint8Array, skies: ReadonlyMap<number, string>, scenes: readonly PreparedScene[]): PictureUse {
  const own = (slot: number, key: SceneKey) => scenes.some(s => s.slot === slot && s.key === key);
  const bands = new Set<number>(), intros = new Set<number>(), reactions = new Set<number>();
  let lawn = false;
  const bandOf = originalMaps(base).filter(m => m.kind === 'band');
  for (let s = 0; s < 4; s++) {
    for (let h = 1; h <= 18; h++) {
      const c = visual[s * 32 + h]!;
      if (!skies.has(s * 32 + h)) bands.add(c);
      if (!own(s, 'scene/reaction')) reactions.add(c);
    }
    if (!own(s, 'scene/clubhouse')) { lawn = true; for (const m of bandOf) if (m.addr === image.u32(CLUB_MAPS + 4 * s)) bands.add(m.course); }
    if (!own(s, 'scene/intro')) intros.add(assignments.find(a => a.slot === s)?.introCourse ?? s);
  }
  return { bands, intros, reactions, lawn };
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

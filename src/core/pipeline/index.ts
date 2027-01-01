/**
 * One-call ROM export: editor courses -> finished ROM set.
 *
 * Order (each step depends on the one before):
 *   1. bridge every editor hole to a ROM hole (custom objects/terrain resolved against the supplied assets)
 *   2. derive per-slot extras: round themes, hard-coded hole options (yardage), the special-table entries of
 *      holes that are identical to an original hole, origin course, preview presentation
 *   3. planExport: hole blocks, course tables, special tables, theme/tree/canopy/hard-coded patches,
 *      custom objects, terrain textures, skies and scene pictures (sharing one pool of sprite tiles, which
 *      also gets the tiles of original pictures the export no longer shows)
 *   4. applyIdentity per replaced slot (names, yardages, generated artwork), all slots sharing one
 *      allocator built from the export's remaining free space
 *   5. hole-picture x offsets (0x7A86C) for every replaced hole picture
 *   6. verification: placed holes re-parse to what was intended; untouched slots keep their course data,
 *      tables and identity art (frame pointers and the C-ROM tiles those frames use)
 *   7. zip (only changed files replaced)
 * No DOM access; runs in a worker or Node.
 */
import type { RomSet } from '../rom/romset';
import type { P1Image } from '../rom/p1';
import { FreeSpaceAllocator } from '../rom/alloc';
import type { Course, Hole as ModelHole } from '../model/course';
import type { UserAsset } from '../model/asset';
import type { Hole as CoreHole } from '../course/types';
import { readCourse, readCourseEntry } from '../course/directory';
import { isMusicAsset, encodeMusic } from '../music/model';
import { installSongs, MUSIC_SPACE } from '../music/install';
import type { EncodedSong } from '../music/sequence';
import { checkSongSite, courseSongRequest, buildSongHook, SONG_HOOK_SIZE } from '../patches/song-hook';
import { serializeHole } from '../course/hole';
import { modelHoleToCore, BridgeError, type BridgeOptions } from '../bridge';
import {
  planExport, readSlotSpecials, originalHoleMatcher,
  type SlotAssignment, type SlotSpecials, type ExportIssue, type ExportReport, type SlotTheme, type SlotHardcoded,
} from '../export';
import { readHoleBands, readCliffRecords, readWaterfallHoles } from '../course/special';
import { applyIdentity, identityFrames, type IdentityOptions, type IdentityReport } from '../identity';
import { readHolePictureDx, writeHolePictureDx } from '../patches/hardcoded';
import { planCustomTerrain, terrainResolver, texturesUsed, textureGrounds, isCustomTerrainWord, type CustomTerrainPlan } from '../customassets/terrain';
import { assetFromXml } from '../xml/asset-xml';
import { parseFrame } from '../gfx/frame';
import { romSurfaceFn, SCENE3D_TYPES } from '../scene3d';
import { readHillRing } from '../course/hills';
import { objectBehaviour } from '../customassets/objects';
import type { RgbaImage } from '../gfx/image';
import { SCENE_KEYS, isSceneKey, type SlotScenes } from '../scenes/model';
import { originalMaps, cellTile } from '../scenes/reclaim';
import { copyScorecard, derivedScorecard, scorecardPhotos, SCORECARD_ROWS, type ScorecardReport, type StoredPicture } from '../scenes/scorecard';
import { resolveThemeRef, isCustomThemeRef, isThemeAsset, themeGround } from '../themes-custom/model';

export const SLOT_NAMES = ['USA', 'Germany', 'Japan', 'Australia'] as const;
const COURSE_KEYS = ['usa', 'germany', 'japan', 'australia'];

export interface PipelineSlot {
  slot: number;                 // 0 USA, 1 Germany, 2 Japan, 3 Australia
  course: Course;               // editor model
  /** round themes; default derived from the course (hole themes, course.themes) */
  theme?: SlotTheme;
  /** hard-coded hole options; yardages default to the holes' yardage overrides */
  hardcoded?: SlotHardcoded;
  /** special tables; default: entries of holes identical to an original hole + the slot's own contest holes */
  specials?: SlotSpecials;
  /**
   * Names and generated artwork. Default: from course meta/artwork. false = keep the slot's original
   * pictures (original holes then bring their own preview pictures when they are identical copies).
   */
  identity?: Partial<IdentityOptions> | false;
}

export interface PipelineOptions {
  level?: number;
  progress?: (step: string, fraction: number) => void;
  decodeImage?: (b64: string) => RgbaImage;
  allowSpareTiles?: boolean;
  /** 3D-view list handling for the bridge (default 'auto') */
  scene3d?: 'auto' | 'regenerate' | 'keep';
  /** skip the zip (dry run for budgets) */
  noZip?: boolean;
  /**
   * Stop after planning (steps 1-5 of the doc: checks, assets, bridge, per-slot extras, planExport): no
   * ROM file is changed and no artwork is generated. For live budgets and issues before a build.
   */
  planOnly?: boolean;
}

/** ExportIssue plus 'info' (notes that need no action). */
export interface PipelineIssue extends Omit<ExportIssue, 'level'> { level: 'error' | 'warning' | 'info' }

export interface PipelineReport {
  ok: boolean;
  issues: PipelineIssue[];
  export?: ExportReport;
  identity: IdentityReport[];
  changedFiles: string[];
  verified: string[];
  /** per replaced slot: entries it uses in the shared special tables (water bands, cliffs, waterfalls) */
  slots: { slot: number; bands: number; cliffs: number; waterfalls: number; origin?: number }[];
  /** own music: bytes used in the sound program */
  music?: { songs: string[]; used: number; total: number };
  /** scorecard background of each slot that got one of its own */
  scorecards?: ScorecardReport[];
  /** program ROM bytes still free after names and artwork (when identity ran) */
  artworkFree?: number;
}

export interface PipelineResult {
  ok: boolean;
  zip: Uint8Array;
  report: PipelineReport;
  /**
   * planOnly runs that placed the holes: the planned program ROM image, the changed sprite ROMs
   * (custom objects / textures) and the final ROM-format holes per slot, exactly as a build would
   * write them. Previews use this so they cannot diverge from the export.
   */
  plan?: { image: P1Image; files?: ReadonlyMap<string, Uint8Array>; assignments: SlotAssignment[] };
}

/** The asset a picture key refers to (refs in course files may lack the 'user:' part). */
const overrideAsset = (assets: ReadonlyMap<string, UserAsset>, ref: string): UserAsset | undefined => assets.get(ref) ?? assets.get('user:' + ref.replace(/^user:/, ''));

/** 'game:theme/japan' -> 2 */
export function themeCourse(ref: string): number | undefined {
  const m = /^game:theme\/([a-z]+)$/.exec(ref);
  const i = m ? COURSE_KEYS.indexOf(m[1]!) : -1;
  return i >= 0 ? i : undefined;
}

function perHole(values: number[], slot: number): number | number[] | undefined {
  if (values.every(v => v === slot)) return undefined;
  return values.every(v => v === values[0]) ? values[0] : values;
}

/**
 * The SlotTheme a course asks for when placed in slot (undefined when nothing differs). Same rules as the UI.
 * Custom themes (user:/pack: refs, src/core/themes-custom) resolve through 'assets': the hole uses the theme's
 * base course for everything but the band, and its music when the course's music follows the scenery.
 */
export function courseSlotTheme(course: Course, slot: number, assets?: ReadonlyMap<string, UserAsset>): SlotTheme | undefined {
  const res = course.holes.map(h => resolveThemeRef(h.theme, assets, slot));
  const holeTheme = res.map(r => r.base), holeMusic = res.map(r => r.music);
  const t: SlotTheme = {};
  const visual = perHole(holeTheme, slot); if (visual !== undefined) t.visual = visual;
  if (res.some(r => r.custom)) t.backdrop = res.map(r => r.custom ?? null);
  const mu = course.themes?.music;
  if (mu !== undefined) {
    const vals = mu === 'holes' ? holeMusic : mu === 'custom' ? course.holes.map((h, i) => h.music ?? holeMusic[i]!) : holeTheme.map(() => mu);
    const music = perHole(vals, slot); if (music !== undefined) t.music = music;
  }
  for (const k of ['voice', 'clubhouse', 'scorecard'] as const) {
    const v = course.themes?.[k]; if (typeof v === 'number' && v !== slot) t[k] = v;
  }
  return Object.keys(t).length ? t : undefined;
}

/** Most common hole scenery course (for the intro / best-score scenery); undefined when it is the slot's own. */
export function sceneryCourseFor(course: Course, slot: number, assets?: ReadonlyMap<string, UserAsset>): number | undefined {
  const n = [0, 0, 0, 0];
  for (const h of course.holes) n[resolveThemeRef(h.theme, assets, slot).base]!++;
  let best = slot; for (let c = 0; c < 4; c++) if (n[c]! > n[best]!) best = c;
  return best === slot ? undefined : best;
}

/** The sky the scorecard background is made from: the one most holes use, when at least half of the holes have a custom sky. */
export function scorecardSky(course: Course, assets: ReadonlyMap<string, UserAsset>): string | undefined {
  const n = new Map<string, number>();
  for (const h of course.holes) if (isCustomThemeRef(h.theme) && isThemeAsset(assets.get(h.theme))) n.set(h.theme, (n.get(h.theme) ?? 0) + 1);
  const all = [...n.values()].reduce((a, b) => a + b, 0);
  return all * 2 >= course.holes.length ? [...n].sort((a, b) => b[1] - a[1])[0]?.[0] : undefined;
}

/** Resolve the custom assets a set of courses can use: the supplied map plus assets embedded in the course files. */
export function collectAssets(courses: Course[], supplied: ReadonlyMap<string, UserAsset> | readonly UserAsset[] = []): Map<string, UserAsset> {
  const out = new Map<string, UserAsset>();
  const add = (ref: string, a: UserAsset) => { if (!out.has(ref)) out.set(ref, a); };
  if (Array.isArray(supplied)) for (const a of supplied as readonly UserAsset[]) add(a.id.includes(':') ? a.id : 'user:' + a.id, a);
  else for (const [k, a] of supplied as ReadonlyMap<string, UserAsset>) add(k, a);
  for (const c of courses) for (const e of c.embeddedAssets) {
    try { const a = assetFromXml(e.xml); add(e.id.includes(':') ? e.id : 'user:' + e.id, a); } catch { /* reported when used */ }
  }
  return out;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Room left in the shared special tables (water band 6, cliff 6, waterfall 3) after the slots that are not replaced. */
export const SPECIAL_CAPACITY = { bands: 6, cliffs: 6, waterfalls: 3 } as const;
type Room = { bands: number; cliffs: number; waterfalls: number };

/**
 * Special-table entries for holes identical to an original hole, renumbered to their new position, within
 * the room left in the shared tables (entries that do not fit are dropped with a warning: the hole then
 * plays without that sunken band / cliff / waterfall decoration).
 */
function derivedSpecials(base: P1Image, slot: number, holes: CoreHole[], match: ReturnType<typeof originalHoleMatcher>, room: Room, issues: PipelineIssue[]): SlotSpecials {
  const bands = readHoleBands(base), cliffs = readCliffRecords(base), falls = readWaterfallHoles(base);
  const s: SlotSpecials = { bands: [], cliffs: [], waterfalls: [], contest: readSlotSpecials(base, slot).contest };
  const dropped: string[] = [];
  holes.forEach((h, i) => {
    const o = match(h); if (!o) return;
    for (const b of bands) if (b.course === o.course && b.hole === o.hole) { if (room.bands > 0) { room.bands--; s.bands.push({ hole: i + 1, yLo: b.yLo, yHi: b.yHi }); } else dropped.push('water band of hole ' + (i + 1)); }
    for (const c of cliffs) if (c.course === o.course && c.hole === o.hole) { if (room.cliffs > 0) { room.cliffs--; s.cliffs.push({ hole: i + 1, stampList: c.stampList, paletteStream: c.paletteStream }); } else dropped.push('cliff of hole ' + (i + 1)); }
    for (const w of falls) if (w.course === o.course && w.hole === o.hole) { if (room.waterfalls > 0) { room.waterfalls--; s.waterfalls.push(i + 1); } else dropped.push('waterfall of hole ' + (i + 1)); }
  });
  if (dropped.length) issues.push({ level: 'warning', slot, code: 'special-dropped', message: SLOT_NAMES[slot] + ': the game\'s shared tables are full, so these copied decorations are left out: ' + dropped.join(', ') });
  // contest holes must point at holes that exist (all do: 1..18); keep the slot's
  return s;
}

/** Plan and build. The ROM set's working copy is reset first and holds the result afterwards. */
export function buildExport(rom: RomSet, slots: PipelineSlot[], customAssets: ReadonlyMap<string, UserAsset> | readonly UserAsset[] = [], opts: PipelineOptions = {}): PipelineResult {
  const progress = opts.progress ?? (() => {});
  const issues: PipelineIssue[] = [];
  const identity: IdentityReport[] = [];
  const verified: string[] = [];
  const slotUse: PipelineReport['slots'] = [];
  let artworkFree: number | undefined;
  let musicReport: PipelineReport['music'];
  const scorecards: ScorecardReport[] = [];
  const report = (ok: boolean, exp?: ExportReport): PipelineReport => ({ ok, issues, ...(exp ? { export: exp } : {}), identity, changedFiles: ok ? rom.changedFiles() : [], verified, slots: slotUse, ...(artworkFree !== undefined ? { artworkFree } : {}), ...(musicReport ? { music: musicReport } : {}), ...(scorecards.length ? { scorecards } : {}) });
  const fail = (exp?: ExportReport): PipelineResult => ({ ok: false, zip: new Uint8Array(0), report: report(false, exp) });

  rom.reset();
  const base = rom.originalP1();
  if (!slots.length) { issues.push({ level: 'error', code: 'nothing', message: 'choose a course for at least one slot' }); return fail(); }
  const seenSlot = new Set<number>(), seenCourse = new Set<Course>();
  for (const s of slots) {
    if (!(s.slot >= 0 && s.slot < 4)) issues.push({ level: 'error', code: 'slot', message: 'slot must be 0..3' });
    if (seenSlot.has(s.slot)) issues.push({ level: 'error', slot: s.slot, code: 'slot-twice', message: SLOT_NAMES[s.slot] + ' is assigned twice' });
    if (seenCourse.has(s.course)) issues.push({ level: 'error', slot: s.slot, code: 'course-twice', message: SLOT_NAMES[s.slot] + ': this course is already used for another slot' });
    seenSlot.add(s.slot); seenCourse.add(s.course);
  }
  if (issues.length) return fail();

  // ---- 1. assets, custom terrain plan, bridge
  progress('Checking courses', 0.05);
  const assets = collectAssets(slots.map(s => s.course), customAssets);
  const allHoles: ModelHole[] = slots.flatMap(s => s.course.holes);
  const texRefs = [...texturesUsed(allHoles)].sort();
  let terrainPlan: CustomTerrainPlan | undefined;
  if (texRefs.length) {
    const texAssets: UserAsset[] = [];
    for (const r of texRefs) { const a = assets.get(r); if (a) texAssets.push({ ...a, id: r }); else issues.push({ level: 'error', code: 'texture-missing', message: 'custom terrain texture "' + r + '" is used but not supplied' }); }
    const used = new Set<number>();
    for (const h of allHoles) for (const w of h.terrain) if (!isCustomTerrainWord(w)) used.add(w & 0x1fff);
    // the map palettes are recoloured on holes with a ground colour: textures there are matched to the new colours
    const holeGround = new Map(slots.flatMap(s => s.course.holes.map((h, i) => [h, themeGround(s.theme ? s.theme.backdrop?.[i] : h.theme, assets)] as const)));
    terrainPlan = planCustomTerrain(base, rom.original('200-c1.c1'), texAssets, { extraUsed: used, grounds: textureGrounds(allHoles, h => holeGround.get(h)), ...(opts.decodeImage ? { decode: opts.decodeImage } : {}) });
  }
  const bridgeOpts: BridgeOptions = {
    customObject: id => {
      const a = assets.get(id);
      if (!a || a.kind !== 'object') return undefined;
      try { return objectBehaviour(a); } catch { return undefined; }
    },
    ...(terrainPlan ? { customTerrain: terrainResolver(terrainPlan) } : {}),
    // 3D tee view lists: untouched original holes keep theirs (fingerprint), edited/new holes are regenerated
    scene3d: { surface: romSurfaceFn(base), mode: opts.scene3d ?? 'auto' },
    hills: { ring: readHillRing(base), surface: romSurfaceFn(base) }, greenRoom: true,
  };
  const match = originalHoleMatcher(base);
  const assignments: SlotAssignment[] = [];
  const room: Room = { ...SPECIAL_CAPACITY };
  {
    const replacedSet = new Set(slots.map(s => s.slot));
    for (const b of readHoleBands(base)) if (!replacedSet.has(b.course)) room.bands--;
    for (const c of readCliffRecords(base)) if (!replacedSet.has(c.course)) room.cliffs--;
    for (const w of readWaterfallHoles(base)) if (!replacedSet.has(w.course)) room.waterfalls--;
    for (const s of slots) if (s.specials) { room.bands -= s.specials.bands.length; room.cliffs -= s.specials.cliffs.length; room.waterfalls -= s.specials.waterfalls.length; }
  }
  for (const s of slots) {
    const holes: CoreHole[] = [];
    s.course.holes.forEach((h, i) => {
      try { holes.push(modelHoleToCore(h, bridgeOpts)); }
      catch (e) {
        const probs = e instanceof BridgeError ? e.problems : [(e as Error).message];
        for (const p of probs) issues.push({ level: 'error', slot: s.slot, hole: i + 1, code: 'convert', message: SLOT_NAMES[s.slot] + ' hole ' + (i + 1) + ': ' + p.replace(/^hole \d+: /, '') });
      }
    });
    if (holes.length !== 18) { if (s.course.holes.length !== 18) issues.push({ level: 'error', slot: s.slot, code: 'holes', message: SLOT_NAMES[s.slot] + ': a course needs 18 holes' }); continue; }
    // ---- 2. per-slot extras
    const a: SlotAssignment = { slot: s.slot, holes, specials: s.specials ?? derivedSpecials(base, s.slot, holes, match, room, issues) };
    const origins = holes.map(h => match(h));
    const first = origins[0];
    if (first && origins.every((o, i) => o && o.course === first.course && o.hole === i + 1)) a.origin = first.course;
    s.course.holes.forEach((h, i) => {
      if (isCustomThemeRef(h.theme) && !isThemeAsset(assets.get(h.theme)))
        issues.push({ level: 'error', slot: s.slot, hole: i + 1, code: 'theme-custom-missing', message: SLOT_NAMES[s.slot] + ' hole ' + (i + 1) + ': custom theme ' + h.theme + ' is not in your library or in the course file' });
    });
    const theme = s.theme ?? courseSlotTheme(s.course, s.slot, assets); if (theme) a.theme = theme;
    if (s.identity !== false) {
      const intro = s.identity?.sceneryCourse ?? sceneryCourseFor(s.course, s.slot, assets); if (intro !== undefined) a.introCourse = intro;
      const scenes: SlotScenes = {};
      for (const key of SCENE_KEYS) {
        const ref = s.course.artwork.overrides[key]; if (!ref) continue;
        const asset = overrideAsset(assets, ref);
        if (asset) scenes[key] = asset;
        else issues.push({ level: 'warning', slot: s.slot, code: 'artwork', message: SLOT_NAMES[s.slot] + ': replacement picture ' + ref + ' for ' + key + ' is missing; the original picture is kept' });
      }
      if (Object.keys(scenes).length) a.scenes = scenes;
    }
    const yardages = s.course.holes.map(h => h.yardage);
    const hc: SlotHardcoded = { ...(yardages.some(y => y !== undefined) ? { yardages } : {}), ...(s.hardcoded ?? {}) };
    if (Object.keys(hc).length) a.hardcoded = hc;
    // a slot that gets exactly its own original course back, with nothing else changed, is left alone
    if (s.identity === false && !a.theme && !a.hardcoded && !s.specials) {
      const own = readCourse(base, s.slot).holes;
      if (holes.every((h, i) => sameBytes(serializeHole(h, 0x200000), serializeHole(own[i]!, 0x200000)))) {
        issues.push({ level: 'info', slot: s.slot, code: 'unchanged', message: SLOT_NAMES[s.slot] + ' is its own original course; left untouched' });
        continue;
      }
    }
    if (s.identity === false) {
      // keep the slot's pictures, but identical original holes bring their own preview art
      a.presentation = holes.map((_, i) => {
        const o = origins[i];
        const e = o ? readCourseEntry(base, o.course, o.hole) : readCourseEntry(base, s.slot, i + 1);
        const { holePtr: _p, ...rest } = e; return rest;
      });
      const { holePtr: _q, ...e0 } = readCourseEntry(base, origins[0] ? origins[0].course : s.slot, origins[0] ? origins[0].hole : 1);
      a.presentation.unshift(e0);
    }
    assignments.push(a);
  }
  if (terrainPlan) for (const i of terrainPlan.issues) if (i.level === 'error') issues.push({ level: 'error', code: i.code, message: i.message });
  for (const a of assignments) slotUse.push({ slot: a.slot, bands: a.specials?.bands.length ?? 0, cliffs: a.specials?.cliffs.length ?? 0, waterfalls: a.specials?.waterfalls.length ?? 0, ...(a.origin !== undefined ? { origin: a.origin } : {}) });
  if (issues.some(i => i.level === 'error')) return fail();
  if (!assignments.length) {
    verify(rom, base, [], issues, verified);
    return { ok: true, zip: opts.noZip ? new Uint8Array(0) : rom.exportZip({ level: opts.level ?? 6 }), report: report(true) };
  }

  // ---- 2b. own music: which song each hole asks for, encoded; the song hook then replaces the theme music patch
  const songRefs: string[] = [], holeSongs = new Map<number, (number | undefined)[]>();
  for (const s of slots) if (s.course.themes?.song || s.course.holes.some(h => h.song)) holeSongs.set(s.slot, s.course.holes.map(h => {
    const ref = h.song ?? s.course.themes?.song; if (!ref) return undefined;
    if (!songRefs.includes(ref)) songRefs.push(ref);
    return songRefs.indexOf(ref);
  }));
  const songs: EncodedSong[] = [];
  for (const ref of songRefs) {
    const a = assets.get(ref);
    if (!isMusicAsset(a)) { issues.push({ level: 'error', code: 'music-missing', message: 'the music ' + ref + ' is not in your library or in the course file' }); continue; }
    try {
      const e = encodeMusic(a); songs.push(e.song);
      for (const w of e.arrangement.warnings) issues.push({ level: 'warning', code: 'music', message: 'Music "' + a.name + '": ' + w });
    } catch (e) { issues.push({ level: 'error', code: 'music', message: 'Music "' + a.name + '": ' + (e as Error).message }); }
  }
  const themeMusic = new Map(assignments.map(a => [a.slot, a.theme?.music]));
  if (songs.length) for (const a of assignments) if (a.theme?.music !== undefined) { const { music: _m, ...rest } = a.theme; a.theme = rest; }
  if (issues.some(i => i.level === 'error')) return fail();

  // ---- 3. plan
  progress('Placing holes in the program ROM', 0.15);
  const planned = planExport(rom, assignments, {
    ...(assets.size ? { customAssets: assets } : {}),
    ...(terrainPlan ? { customTerrain: terrainPlan } : {}),
    ...(opts.decodeImage ? { decodeImage: opts.decodeImage } : {}),
  });
  for (const i of planned.report.issues) {
    // identity generates the preview art, so the planner's "still shows the original" warning does not apply
    if (i.code === 'preview-art' && slots.find(s => s.slot === i.slot)?.identity !== false) continue;
    if (i.code === 'objects' && i.hole !== undefined && i.slot !== undefined) {
      // the bridge may add 3D-view stamps (green/bunker/pond) the editor's object count does not show
      const s = slots.find(x => x.slot === i.slot), a = assignments.find(x => x.slot === i.slot);
      const added = s && a ? a.holes[i.hole - 1]!.objects.length - s.course.holes[i.hole - 1]!.objects.length : 0;
      if (added > 0) {
        const stamps = a!.holes[i.hole - 1]!.objects.filter(o => SCENE3D_TYPES.has(o.type)).length;
        issues.push({ ...i, message: i.message + ' (including ' + stamps + ' 3D-view stamps made from the painted green/bunker/pond areas, ' + added + ' more records than the editor shows; merge or remove painted bunkers, or remove objects)' });
        continue;
      }
    }
    issues.push(i);
  }
  if (!planned.report.ok) return fail(planned.report);
  const alloc = new FreeSpaceAllocator(planned.report.pool.freeRanges);
  let soundProgram: Uint8Array | undefined, samples: Uint8Array | undefined;
  if (songs.length) try {
    soundProgram = rom.original('200-m1.m1').slice();
    const put = installSongs(soundProgram, () => samples ??= rom.original('200-v4.v4').slice(), songs);
    checkSongSite(base);
    const words = Array.from({ length: 128 }, (_, i) => {
      const slot = i >> 5, hole = Math.min(17, Math.max(0, (i & 31) - 1)), m = themeMusic.get(slot), own = holeSongs.get(slot)?.[hole];
      return own !== undefined ? put.requests[own]! : courseSongRequest(base, Array.isArray(m) ? m[hole]! : m ?? slot);
    });
    const at = alloc.tryAlloc(SONG_HOOK_SIZE, 2, 'song patch');
    if (at === undefined) throw new Error('no free program ROM space for the music patch (' + SONG_HOOK_SIZE + ' bytes)');
    const hook = buildSongHook(at, words);
    planned.image.write(at, hook.bytes); planned.image.write(hook.site.addr, hook.site.bytes);
    musicReport = { songs: songRefs.map(r => assets.get(r)!.name), used: put.used, total: MUSIC_SPACE };
  } catch (e) { issues.push({ level: 'error', code: 'music-space', message: 'Music: ' + (e as Error).message }); return fail(planned.report); }
  if (opts.planOnly) return { ok: !issues.some(i => i.level === 'error'), zip: new Uint8Array(0), report: { ...report(false, planned.report), ok: !issues.some(i => i.level === 'error') },
    plan: { image: planned.image, ...(planned.files ? { files: planned.files } : {}), assignments } };
  rom.p1().bytes.set(planned.image.bytes);
  if (planned.files) for (const [name, bytes] of planned.files) rom.raw(name).set(bytes);
  if (soundProgram) rom.raw('200-m1.m1').set(soundProgram);
  if (samples) rom.raw('200-v4.v4').set(samples);

  // ---- 4. names and artwork
  const p1 = rom.p1();
  for (const [k, s] of slots.entries()) {
    if (s.identity === false) continue;
    progress('Writing names and artwork (' + SLOT_NAMES[s.slot] + ')', 0.3 + 0.4 * k / slots.length);
    const a = assignments.find(x => x.slot === s.slot)!;
    const c = s.course;
    const overrides: Record<string, UserAsset> = {};
    for (const [key, ref] of Object.entries(c.artwork.overrides)) {
      if (isSceneKey(key)) continue;   // written by planExport
      const asset = overrideAsset(assets, ref);
      if (asset) overrides[key] = asset;
      else issues.push({ level: 'warning', slot: s.slot, code: 'artwork', message: SLOT_NAMES[s.slot] + ': replacement picture ' + ref + ' for ' + key + ' is missing; the generated picture is used' });
    }
    const ownIntro = planned.report.scenes?.pictures.some(p => p.slot === s.slot && p.key === 'scene/intro');
    const io: IdentityOptions = {
      shortName: c.meta.shortName, label: c.meta.label, holes: a.holes,
      yardages: c.holes.map(h => h.yardage), overrides,
      featuredHole: c.artwork.featuredHole, cameraAngle: c.artwork.cameraAngle, dither: c.artwork.dither ?? 'ordered',
      ...(c.meta.strokeTitle ? { strokeTitle: c.meta.strokeTitle } : {}),
      ...(c.meta.matchTitle ? { matchTitle: c.meta.matchTitle } : {}),
      ...(s.identity ?? {}),
    };
    // the planner has written the course's own intro picture, or counted on this course's scenery
    delete io.sceneryCourse;
    if (!ownIntro && a.introCourse !== undefined) io.sceneryCourse = a.introCourse;
    try {
      const r = applyIdentity(rom, s.slot, io, { alloc, ...(opts.allowSpareTiles ? { allowSpareTiles: true } : {}) });
      identity.push(r);
      for (const w of r.warnings) issues.push({ level: 'warning', slot: s.slot, code: 'artwork', message: SLOT_NAMES[s.slot] + ': ' + w });
      // ---- 5. hole-picture x offsets: generated pictures are centred (0); kept pictures follow their source
      const kept = new Set(io.keep ?? []);
      for (let h = 1; h <= 18; h++) {
        if (!kept.has('holePicture/' + h)) writeHolePictureDx(p1, s.slot, h, 0);
      }
    } catch (e) {
      issues.push({ level: 'error', slot: s.slot, code: 'identity', message: SLOT_NAMES[s.slot] + ': names/artwork failed: ' + (e as Error).message });
    }
  }
  // ---- 5b. scorecard backgrounds, after everything else that needs program ROM space. A picture chosen for it was
  // written by planExport and a chosen original by the slot's theme; the rest follow the course's own look
  for (const s of slots) {
    if (s.identity === false) continue;
    const drawn = planned.report.scenes?.pictures.filter(p => p.slot === s.slot) ?? [];
    const own = drawn.find(p => p.key === 'scene/scorecard');
    if (own) { scorecards.push({ slot: s.slot, source: 'picture', p1Bytes: 0 }); continue; }
    if (s.course.themes?.scorecard !== undefined || s.theme?.scorecard !== undefined) continue;
    const sky = planned.report.customThemes?.themes.find(t => t.ref === scorecardSky(s.course, assets));
    const picture = drawn.find(p => p.key === 'scene/intro') ?? drawn.find(p => p.key === 'scene/reaction') ?? (sky ? undefined : drawn.find(p => p.key === 'scene/clubhouse'));
    const from: StoredPicture | undefined = picture ? { map: picture.map, list: picture.list, columns: picture.columns, rows: picture.rows }
      : sky ? { map: sky.map, list: sky.paletteList, columns: 32, rows: 6 } : undefined;
    const p1Bytes = from && derivedScorecard(p1, alloc, s.slot, from);
    if (p1Bytes !== undefined) { scorecards.push({ slot: s.slot, source: picture ? picture.key as 'scene/intro' : 'sky', p1Bytes }); continue; }
    const course = sceneryCourseFor(s.course, s.slot, assets) ?? s.slot;
    if (from) issues.push({ level: 'warning', slot: s.slot, code: 'scorecard-room', message: SLOT_NAMES[s.slot] + ': there is no program ROM space left for a scorecard background in the course\'s own style; the original one of ' + SLOT_NAMES[course] + ' is used' });
    if (course !== s.slot) copyScorecard(base, p1, s.slot, course);
    if (from || course !== s.slot) scorecards.push({ slot: s.slot, source: 'original', course, p1Bytes: 0 });
  }
  if (slots.some(s => s.identity !== false)) artworkFree = alloc.report().free;
  // identity disabled: identical original holes keep their source picture (moved with presentation? no:
  // hole pictures live in the 0x7A74C table, so copy the pointer and its x offset)
  for (const s of slots) {
    if (s.identity !== false) continue;
    const a = assignments.find(x => x.slot === s.slot);
    if (!a) continue; // left untouched
    a.holes.forEach((h, i) => {
      const o = match(h); if (!o) return;
      const src = identityFrames(base, o.course).find(f => f.key === 'holePicture/' + o.hole)!;
      const dst = identityFrames(p1, s.slot).find(f => f.key === 'holePicture/' + (i + 1))!;
      for (const ad of dst.ptrAddr) p1.w32(ad, src.frame);
      writeHolePictureDx(p1, s.slot, i + 1, readHolePictureDx(base, o.course, o.hole));
    });
  }
  if (issues.some(i => i.level === 'error')) return fail(planned.report);

  // ---- 6. verification
  progress('Checking the result', 0.75);
  verify(rom, base, assignments, issues, verified, planned.report.tilePool?.freed.map(f => f.addr));
  if (issues.some(i => i.level === 'error')) return fail(planned.report);

  // ---- 7. zip
  progress('Compressing turfmast.zip', 0.85);
  const zip = opts.noZip ? new Uint8Array(0) : rom.exportZip({ level: opts.level ?? 6 });
  progress('Done', 1);
  return { ok: true, zip, report: report(true, planned.report) };
}

/** Re-parse placed holes; untouched slots keep course data, tables, identity frames and their tiles. */
export function verify(rom: RomSet, base: P1Image, assignments: SlotAssignment[], issues: PipelineIssue[], verified: string[], freedMaps: readonly number[] = []): void {
  const p1 = rom.p1();
  const replaced = new Set(assignments.map(a => a.slot));
  for (const a of assignments) {
    const c = readCourse(p1, a.slot);
    let bad = 0;
    c.holes.forEach((_, i) => {
      const want = serializeHole(a.holes[i]!, c.layouts[i]!.start);
      if (!sameBytes(want, p1.slice(c.layouts[i]!.start, want.length))) bad++;
    });
    if (bad) issues.push({ level: 'error', slot: a.slot, code: 'verify-holes', message: SLOT_NAMES[a.slot] + ': ' + bad + ' hole(s) do not read back as written' });
    else verified.push(SLOT_NAMES[a.slot] + ': 18 holes read back exactly');
  }
  const oc1 = rom.original('200-c1.c1'), oc2 = rom.original('200-c2.c2');
  const c1 = rom.current('200-c1.c1'), c2 = rom.current('200-c2.c2');
  const tileSame = (t: number) => { const o = t * 64; if (o + 64 > oc1.length) return true; for (let k = 0; k < 64; k++) if (oc1[o + k] !== c1[o + k] || oc2[o + k] !== c2[o + k]) return false; return true; };
  // original skies, course pictures and reaction backdrops that can still be shown keep their cells and tiles
  const freed = new Set(freedMaps);
  for (const m of originalMaps(base)) {
    if (freed.has(m.addr)) continue;
    let ok = sameBytes(base.slice(m.addr, 4 * m.cells), p1.slice(m.addr, 4 * m.cells));
    for (let i = 0; ok && i < m.cells; i++) ok = tileSame(cellTile(base, m.addr + 4 * i));
    if (!ok) issues.push({ level: 'error', code: 'verify-pictures', message: 'the original ' + m.kind + ' picture of ' + SLOT_NAMES[m.course] + ' changed although the game can still show it' });
  }
  // so do the scorecard photos, whatever the slots show: the staff roll has them all
  for (const map of scorecardPhotos(base)) {
    const cells = SCORECARD_ROWS * 20;
    let ok = sameBytes(base.slice(map, 4 * cells), p1.slice(map, 4 * cells));
    for (let i = 0; ok && i < cells; i++) ok = tileSame(cellTile(base, map + 4 * i));
    if (!ok) issues.push({ level: 'error', code: 'verify-pictures', message: 'an original scorecard picture changed although the staff roll shows it' });
  }
  // tiles referenced by frames reachable from untouched slots must be unchanged, and so must every
  // tile any original frame outside the replaced slots' identity art uses (sampled through those slots)
  for (let s = 0; s < 4; s++) {
    if (replaced.has(s)) continue;
    const before = readCourse(base, s), after = readCourse(p1, s);
    const spanSame = sameBytes(base.slice(before.span.start, before.span.end - before.span.start), p1.slice(before.span.start, before.span.end - before.span.start));
    const tableSame = sameBytes(base.slice(before.tableAddr, 19 * 24), p1.slice(after.tableAddr, 19 * 24)) && before.tableAddr === after.tableAddr;
    if (!spanSame || !tableSame) { issues.push({ level: 'error', slot: s, code: 'verify-untouched', message: SLOT_NAMES[s] + ' changed although it was not replaced' }); continue; }
    const fb = identityFrames(base, s), fa = identityFrames(p1, s);
    let framesSame = true, tilesSame = true;
    for (const f of fb) {
      const g = fa.find(x => x.key === f.key);
      if (!g || g.frame !== f.frame) { framesSame = false; continue; }
      if (!f.frame) continue;
      let fr; try { fr = parseFrame(base, f.frame); } catch { continue; }
      for (const part of fr.parts) for (const t of part.tiles) {
        if (!t) continue;
        if (!tileSame(t)) tilesSame = false;
      }
      if (!sameBytes(base.slice(f.frame, fr.size), p1.slice(f.frame, fr.size))) framesSame = false;
    }
    if (!framesSame || !tilesSame) issues.push({ level: 'error', slot: s, code: 'verify-untouched-art', message: SLOT_NAMES[s] + ': its course pictures changed although the slot was not replaced' + (framesSame ? ' (tiles)' : ' (frames)') });
    else verified.push(SLOT_NAMES[s] + ': untouched (course data, tables, ' + fb.length + ' pictures and their tiles)');
  }
}

export { readCourseEntry };

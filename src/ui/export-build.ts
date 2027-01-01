/**
 * ROM export used by the export dialog, the emulator panel (main thread or the export worker):
 * editor courses -> src/core/pipeline buildExport (bridge with custom objects / textures / 3D-view
 * lists, themes, yardages, special tables, planExport incl. C1/C2, names and artwork, hole-picture
 * offsets, verification) -> zip, changed files, IPS/BPS patches and an export profile. No DOM access.
 */
import type { Course } from '../core/model/course';
import type { RomSet } from '../core/rom/romset';
import type { TurfmastFile } from '../core/rom/validate';
import { sha256Hex } from '../core/rom/validate';
import { modelHoleToCore, BridgeError } from '../core/bridge';
import type { SlotAssignment, ExportIssue, ExportReport } from '../core/export';
import { buildExport as pipelineBuild, type PipelineIssue, type PipelineReport, type PipelineSlot } from '../core/pipeline';
import type { Hole as CoreHole } from '../core/course/types';
import { readHillRing } from '../core/course/hills';
import { romSurfaceFn } from '../core/scene3d';
import { courseToXml, esc } from '../core/xml/course-xml';
import { makeIps, makeBps } from '../core/patchfmt';
import { exportHooks, type BudgetRow } from './export-hooks';
import './export-integration';
import { identityBudget } from './export-integration';
import { sharedTableUsage } from '../core/export/themes';
import type { ExportOptions } from '../core/export';
import type { UserAsset } from '../core/model/asset';
import { objectBehaviour } from '../core/customassets/objects';
import { planCustomTerrain, terrainResolver, texturesUsed, textureGrounds, isCustomTerrainWord } from '../core/customassets/terrain';
import { embeddedAssetMap, courseAssetRefs, isCustomRef } from './custom-assets';
import { isThemeAsset, themeGround } from '../core/themes-custom/model';

/** Main-thread fallback for user/pack refs that are not embedded in the course (set from the library). */
let libraryResolve: ((ref: string) => UserAsset | undefined) | undefined;
export function setExportAssetResolver(f: ((ref: string) => UserAsset | undefined) | undefined): void { libraryResolve = f; }
export function exportAssetResolver(): ((ref: string) => UserAsset | undefined) | undefined { return libraryResolve; }

export const SLOT_NAMES = ['USA', 'Germany', 'Japan', 'Australia'] as const;

export interface SlotChoice { slot: number; course: Course }

export interface PlanSummary {
  ok: boolean;
  /** the pipeline's merged issues ('info' notes need no action) */
  issues: PipelineIssue[];
  budget: BudgetRow[];
  report?: ExportReport;
  /** the full pipeline report (identity reports, verification, slot table usage) */
  pipeline?: PipelineReport;
}

export interface BuiltExport extends PlanSummary {
  zip: Uint8Array;
  changed: { name: TurfmastFile; data: Uint8Array; ips?: Uint8Array; bps: Uint8Array }[];
  profileXml: string;
}

export type Progress = (step: string, fraction: number) => void;

/**
 * Editor courses -> planner assignments for the previews (playtest image, artwork preview); conversion
 * problems become issues tied to slot/hole. Unlike the export (src/core/pipeline) it keeps the holes' stored
 * 3D-view lists instead of regenerating them from the terrain.
 */
export function toAssignments(choices: SlotChoice[], rom: RomSet): { assignments: SlotAssignment[]; issues: ExportIssue[]; options: ExportOptions } {
  const issues: ExportIssue[] = [];
  const assignments: SlotAssignment[] = [];
  const used = new Set<Course>();
  // custom (user / pack) assets: course-embedded first, then the library (main thread only)
  const assets = new Map<string, UserAsset>();
  for (const ch of choices) {
    const emb = embeddedAssetMap(ch.course);
    for (const ref of courseAssetRefs(ch.course)) {
      const a = emb.get(ref) ?? libraryResolve?.(ref);
      if (a) assets.set(ref, a);
    }
  }
  const options: ExportOptions = {};
  const objectAssets = new Map([...assets].filter(([, a]) => a.kind === 'object' || isThemeAsset(a)));
  if (objectAssets.size) options.customAssets = objectAssets;
  const texRefs = new Set<string>();
  const extraUsed = new Set<number>();
  for (const ch of choices) {
    for (const r of texturesUsed(ch.course.holes)) texRefs.add(r);
    for (const h of ch.course.holes) for (const w of h.terrain) if (!isCustomTerrainWord(w)) extraUsed.add(w & 0x1fff);
  }
  let resolveTerrain: ((ref: string, variant: number) => number | undefined) | undefined;
  if (texRefs.size) {
    const list: UserAsset[] = [];
    for (const r of [...texRefs].sort()) { const a = assets.get(r); if (a) list.push({ ...a, id: r }); }
    const plan = planCustomTerrain(rom.originalP1(), rom.original('200-c1.c1'), list, { extraUsed, grounds: textureGrounds(choices.flatMap(c => c.course.holes), h => themeGround(h.theme, assets)) });
    options.customTerrain = plan;
    resolveTerrain = terrainResolver(plan);
  }
  const resolveObject = (ref: string) => {
    const a = assets.get(ref);
    if (!a || a.kind !== 'object') return undefined;
    try { return objectBehaviour(a); } catch { return undefined; }
  };
  for (const ch of choices) for (const ref of courseAssetRefs(ch.course)) if (isCustomRef(ref) && !assets.has(ref))
    issues.push({ level: 'error', slot: ch.slot, code: 'asset-missing', message: SLOT_NAMES[ch.slot] + ': custom asset ' + ref + ' is not in your library or in the course file' });
  const p1 = rom.originalP1(), hills = { ring: readHillRing(p1), surface: romSurfaceFn(p1) };
  for (const ch of choices) {
    if (used.has(ch.course)) { issues.push({ level: 'error', slot: ch.slot, code: 'course-twice', message: SLOT_NAMES[ch.slot] + ': this course is already used for another slot' }); continue; }
    used.add(ch.course);
    const holes: CoreHole[] = [];
    ch.course.holes.forEach((h, i) => {
      try { holes.push(modelHoleToCore(h, { customObject: resolveObject, hills, greenRoom: true, ...(resolveTerrain ? { customTerrain: resolveTerrain } : {}) })); }
      catch (e) {
        const probs = e instanceof BridgeError ? e.problems : [(e as Error).message];
        for (const p of probs) issues.push({ level: 'error', slot: ch.slot, hole: i + 1, code: 'convert', message: SLOT_NAMES[ch.slot] + ' hole ' + (i + 1) + ': ' + p.replace(/^hole \d+: /, '') });
      }
    });
    if (holes.length !== ch.course.holes.length) continue;
    let a: SlotAssignment = { slot: ch.slot, holes };
    if (exportHooks.themes) a = exportHooks.themes(a, ch.course, rom, assets);
    assignments.push(a);
  }
  return { assignments, issues, options };
}

/** Budget rows for custom objects / textures from a planner report. */
export function customBudget(r: ExportReport): BudgetRow[] {
  const rows: BudgetRow[] = [];
  if (r.custom) {
    rows.push({ label: 'Custom objects: sprite tiles (C-ROM)', used: r.custom.tilesUsed, total: r.custom.tilesUsed + r.custom.tilesFree, unit: 'tiles' });
    rows.push({ label: 'Custom objects: program ROM bytes (frames, palettes, hooks)', used: r.custom.p1Bytes, total: r.custom.p1Bytes + r.pool.free, unit: 'bytes' });
  }
  if (r.customTerrain) {
    const left = Object.values(r.customTerrain.remaining).reduce((a, b) => a + b, 0);
    rows.push({ label: 'Custom terrain textures (' + r.customTerrain.textures + '): free terrain ids', used: r.customTerrain.tiles, total: r.customTerrain.tiles + left, unit: 'ids' });
  }
  if (r.customThemes && r.customThemes.themes.length) {
    const t = r.customThemes;
    rows.push({ label: 'Custom themes (' + t.themes.length + '): sprite tiles (C-ROM)', used: t.tilesUsed, total: t.tilesUsed + t.tilesFree, unit: 'tiles' });
    rows.push({ label: 'Custom themes: program ROM bytes (maps, palettes, patch)', used: t.p1Bytes, total: t.p1Bytes + r.pool.free, unit: 'bytes' });
  }
  if (r.scenes?.pictures.length) rows.push({ label: 'Scene pictures (' + r.scenes.pictures.length + '): sprite tiles (C-ROM)', used: r.scenes.tilesUsed, total: r.scenes.tilesUsed + r.scenes.tilesFree, unit: 'tiles' });
  if (r.tilePool?.reclaimed) rows.push({ label: 'All custom graphics: sprite tiles (' + r.tilePool.spare + ' spare + ' + r.tilePool.reclaimed + ' of original pictures no longer shown)',
    used: r.tilePool.used, total: r.tilePool.spare + r.tilePool.reclaimed, unit: 'tiles' });
  return rows;
}

/** Shared course/hole tables: entries kept by the original slots that stay + those added. */
export function sharedTableBudget(rom: RomSet, assignments: SlotAssignment[]): BudgetRow[] {
  const usage = sharedTableUsage(rom.originalP1(), assignments.map(a => ({
    slot: a.slot, bands: a.specials?.bands.length ?? 0, cliffs: a.specials?.cliffs.length ?? 0, waterfalls: a.specials?.waterfalls.length ?? 0 })));
  const label = { 'water-band': 'Water-crossing bands', cliff: 'Cliff pictures', waterfall: 'Waterfall sounds' } as const;
  return usage.map(u => ({
    label: label[u.table] + ' (shared by all courses: ' + u.bySlot.map((n, s) => SLOT_NAMES[s] + ' ' + n).join(', ') + ')',
    used: u.used, total: u.capacity, unit: 'entries' }));
}

function poolRow(r: ExportReport): BudgetRow {
  return { label: 'Program ROM space for hole data', used: r.pool.used, total: r.pool.total, unit: 'bytes' };
}

/** Custom assets the courses use, resolved from the course files and (main thread) the library. */
export function usedAssets(choices: SlotChoice[]): Map<string, UserAsset> {
  const assets = new Map<string, UserAsset>();
  for (const ch of choices) {
    const emb = embeddedAssetMap(ch.course);
    for (const ref of courseAssetRefs(ch.course)) {
      const a = emb.get(ref) ?? libraryResolve?.(ref);
      if (a) assets.set(ref, a);
    }
  }
  return assets;
}

/** Problems the pipeline would report less clearly: custom assets that are nowhere to be found. */
export function missingAssetIssues(choices: SlotChoice[], assets: Map<string, UserAsset>): PipelineIssue[] {
  const issues: PipelineIssue[] = [];
  for (const ch of choices) for (const ref of courseAssetRefs(ch.course)) if (isCustomRef(ref) && !assets.has(ref))
    issues.push({ level: 'error', slot: ch.slot, code: 'asset-missing', message: SLOT_NAMES[ch.slot] + ': custom asset ' + ref + ' is not in your library or in the course file' });
  return issues;
}

/** Budget rows from a pipeline report (hole data, custom objects/textures, shared tables, artwork). */
export function pipelineBudget(rom: RomSet, r: PipelineReport, choices: SlotChoice[]): BudgetRow[] {
  const rows: BudgetRow[] = [];
  // the hole-data pool is only meaningful once the holes were placed
  if (r.export?.ok) rows.push(poolRow(r.export), ...customBudget(r.export));
  // shared tables: replaced slots bring the entries the pipeline kept for them (dropped ones are warned about)
  const use = choices.map(c => r.slots.find(s => s.slot === c.slot) ?? { slot: c.slot, bands: 0, cliffs: 0, waterfalls: 0 });
  const label = { 'water-band': 'Water-crossing bands', cliff: 'Cliff pictures', waterfall: 'Waterfall sounds' } as const;
  for (const u of sharedTableUsage(rom.originalP1(), use)) rows.push({
    label: label[u.table] + ' (shared by all courses: ' + u.bySlot.map((n, s) => SLOT_NAMES[s] + ' ' + n).join(', ') + ')', used: u.used, total: u.capacity, unit: 'entries' });
  if (r.music) rows.push({ label: 'Own music (' + r.music.songs.join(', ') + '): sound program space', used: r.music.used, total: r.music.total, unit: 'bytes' });
  for (const id of r.identity) rows.push(...identityBudget(id.slot, id));
  if (r.identity.length && r.artworkFree !== undefined) {
    const used = r.identity.reduce((s, id) => s + id.bytesAllocated, 0);
    rows.push({ label: 'Program ROM space for names and artwork (all slots)', used, total: used + r.artworkFree, unit: 'bytes' });
  }
  return rows;
}

function pipelineSlots(choices: SlotChoice[]): PipelineSlot[] {
  return choices.map(c => ({ slot: c.slot, course: c.course }));
}

/** Plan only (no zip, no artwork): the pipeline's issues and budget for the dialog. */
export function planSummary(rom: RomSet, choices: SlotChoice[]): PlanSummary {
  if (!choices.length) return { ok: false, issues: [], budget: [] };
  const assets = usedAssets(choices);
  const issues: PipelineIssue[] = missingAssetIssues(choices, assets);
  if (issues.length) return { ok: false, issues, budget: [] };
  const r = pipelineBuild(rom, pipelineSlots(choices), assets, { planOnly: true, noZip: true });
  rom.reset();
  const budget = pipelineBudget(rom, r.report, choices);
  if (exportHooks.budget) budget.push(...exportHooks.budget(rom, choices));
  return { ok: r.ok, issues: r.report.issues, budget, ...(r.report.export ? { report: r.report.export } : {}), pipeline: r.report };
}

/** Full build through the pipeline. rom's working copy is reset first and holds the result afterwards. */
export async function buildExport(rom: RomSet, choices: SlotChoice[], progress: Progress = () => {}, level = 6): Promise<BuiltExport> {
  progress('Checking courses', 0.02);
  const assets = usedAssets(choices);
  const fail = (issues: PipelineIssue[], budget: BudgetRow[] = [], report?: ExportReport, pipeline?: PipelineReport): BuiltExport =>
    ({ ok: false, issues, budget, ...(report ? { report } : {}), ...(pipeline ? { pipeline } : {}), zip: new Uint8Array(0), changed: [], profileXml: '' });
  if (!choices.length) return fail([{ level: 'error', code: 'nothing', message: 'Choose a custom course for at least one slot.' }]);
  const missing = missingAssetIssues(choices, assets);
  if (missing.length) return fail(missing);
  // the pipeline is synchronous; its progress reaches the dialog through the worker's messages
  const r = pipelineBuild(rom, pipelineSlots(choices), assets, { level, progress: (s, f) => progress(s, Math.min(0.9, f * 0.9)) });
  const budget = pipelineBudget(rom, r.report, choices);
  if (!r.ok) return fail(r.report.issues, budget, r.report.export, r.report);
  progress('Making patches', 0.92);
  const changed: BuiltExport['changed'] = [];
  for (const [name, data] of rom.changedFileBytes()) {
    const orig = rom.original(name);
    const entry: BuiltExport['changed'][number] = { name, data, bps: makeBps(orig, data, 'Turf Maker export') };
    if (data.length <= 0x1000000) entry.ips = makeIps(orig, data);
    changed.push(entry);
  }
  progress('Writing the export profile', 0.97);
  const profileXml = await exportProfileXml(choices, r.report.export);
  progress('Done', 1);
  return { ok: true, issues: r.report.issues, budget, ...(r.report.export ? { report: r.report.export } : {}), pipeline: r.report, zip: r.zip, changed, profileXml };
}

/** Slot -> course name and content hash (SHA-256 of its course XML). No game data. */
export async function exportProfileXml(choices: SlotChoice[], report?: ExportReport): Promise<string> {
  const enc = new TextEncoder();
  const rows: string[] = [];
  for (let s = 0; s < 4; s++) {
    const ch = choices.find(c => c.slot === s);
    if (!ch) { rows.push('  <slot index="' + s + '" original="' + SLOT_NAMES[s] + '" keep="true"/>'); continue; }
    const hash = await sha256Hex(enc.encode(courseToXml(ch.course)));
    rows.push('  <slot index="' + s + '" original="' + SLOT_NAMES[s] + '" course="' + esc(ch.course.meta.name) + '" shortName="' + esc(ch.course.meta.shortName)
      + '" label="' + esc(ch.course.meta.label) + '" author="' + esc(ch.course.meta.author) + '" sha256="' + hash + '"/>');
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n<exportProfile xmlns="https://turfmaker.invalid/ns/export/1" formatVersion="1" created="'
    + new Date().toISOString() + '"' + (report ? ' romBytesUsed="' + report.pool.used + '"' : '') + '>\n' + rows.join('\n') + '\n</exportProfile>\n';
}

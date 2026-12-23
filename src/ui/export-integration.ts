/**
 * Registers the real export hooks: round themes (src/core/export/themes.ts) and course
 * names + generated artwork (src/core/identity). Imported by export-build.ts so the hooks
 * exist both on the main thread and in the export worker. No DOM access.
 */
import type { Course, CourseIndex } from '../core/model/course';
import type { SlotTheme } from '../core/export/themes';
import type { ExportIssue } from '../core/export';
import type { UserAsset } from '../core/model/asset';
import { assetFromXml } from '../core/xml/asset-xml';
import { applyIdentity, type IdentityReport, type IdentityOptions } from '../core/identity';
import { exportHooks, type BudgetRow } from './export-hooks';
import { courseSlotTheme as pipelineSlotTheme } from '../core/pipeline';
import { embeddedAssetMap } from './custom-assets';

const COURSE_KEYS = ['usa', 'germany', 'japan', 'australia'];
const SLOT_NAMES = ['USA', 'Germany', 'Japan', 'Australia'];

/** 'game:theme/japan' -> 2; anything else -> undefined */
export function themeCourse(ref: string): CourseIndex | undefined {
  const m = /^game:theme\/([a-z]+)$/.exec(ref);
  const i = m ? COURSE_KEYS.indexOf(m[1]!) : -1;
  return i >= 0 ? i as CourseIndex : undefined;
}

/**
 * The SlotTheme a course asks for when placed in `slot` (undefined when nothing differs): the pipeline's
 * rules (src/core/pipeline courseSlotTheme); custom themes resolve through 'assets' (default: the
 * themes embedded in the course file).
 */
export function courseSlotTheme(course: Course, slot: number, assets?: ReadonlyMap<string, UserAsset>): SlotTheme | undefined {
  return pipelineSlotTheme(course, slot, assets ?? embeddedAssetMap(course));
}

/** Artwork overrides of a course resolved to user assets (embedded asset XML). */
export function artworkOverrides(course: Course): { overrides: Record<string, UserAsset>; issues: string[] } {
  const overrides: Record<string, UserAsset> = {}; const issues: string[] = [];
  for (const [key, ref] of Object.entries(course.artwork.overrides)) {
    const id = ref.replace(/^user:/, '');
    const e = course.embeddedAssets.find(a => a.id === id || a.id === ref);
    if (!e) { issues.push('picture ' + key + ': the replacement image ' + ref + ' is not in this course file'); continue; }
    try { overrides[key] = assetFromXml(e.xml); } catch (err) { issues.push('picture ' + key + ': ' + (err as Error).message); }
  }
  return { overrides, issues };
}

/** Options for applyIdentity from the editor course. */
export function identityOptions(course: Course): { opts: IdentityOptions; issues: string[] } {
  const { overrides, issues } = artworkOverrides(course);
  const m = course.meta;
  const opts: IdentityOptions = {
    shortName: m.shortName, label: m.label,
    yardages: course.holes.map(h => h.yardage),
    overrides, featuredHole: course.artwork.featuredHole, cameraAngle: course.artwork.cameraAngle,
    dither: course.artwork.dither ?? 'ordered',
  };
  if (m.strokeTitle) opts.strokeTitle = m.strokeTitle;
  if (m.matchTitle) opts.matchTitle = m.matchTitle;
  return { opts, issues };
}

/** Budget rows from an identity report. */
export function identityBudget(slot: number, r: IdentityReport): BudgetRow[] {
  return [
    { label: SLOT_NAMES[slot] + ' artwork: sprite tiles (C-ROM)', used: r.tiles.written, total: r.tiles.poolCapacity, unit: 'tiles' },
    { label: SLOT_NAMES[slot] + ' artwork: palette choices changed', used: r.palettes.length, total: Math.max(r.palettes.length, r.pictures.length), unit: 'pictures' },
  ];
}

/** Last identity report per course + slot (from a preview or a build), for the pre-build budget. */
const lastReports = new WeakMap<Course, { slot: number; report: IdentityReport }>();
export function rememberIdentityReport(course: Course, slot: number, report: IdentityReport): void { lastReports.set(course, { slot, report }); }

export function installExportHooks(): void {
  exportHooks.themes = (a, course, _rom, assets) => {
    const theme = courseSlotTheme(course, a.slot, assets);
    return theme ? { ...a, theme } : a;
  };
  exportHooks.identity = (rom, slot, course, ctx) => {
    const { opts, issues: problems } = identityOptions(course);
    const issues: ExportIssue[] = problems.map(m => ({ level: 'warning', slot, code: 'artwork', message: SLOT_NAMES[slot] + ': ' + m }));
    let r: IdentityReport;
    try { r = applyIdentity(rom, slot, opts, { alloc: ctx.alloc }); }
    catch (e) { return { issues: [...issues, { level: 'error', slot, code: 'identity', message: SLOT_NAMES[slot] + ': names/artwork failed: ' + (e as Error).message }] }; }
    rememberIdentityReport(course, slot, r);
    for (const w of r.warnings) issues.push({ level: 'warning', slot, code: 'artwork', message: SLOT_NAMES[slot] + ': ' + w });
    const budget = identityBudget(slot, r);
    budget.push({ label: 'Program ROM space for names and artwork (' + SLOT_NAMES[slot] + ')', used: r.bytesAllocated, total: r.bytesAllocated + ctx.alloc.report().free, unit: 'bytes' });
    return { issues, budget };
  };
  exportHooks.budget = (_rom, slots) => {
    const rows: BudgetRow[] = [];
    for (const s of slots) { const c = lastReports.get(s.course); if (c && c.slot === s.slot) rows.push(...identityBudget(s.slot, c.report).map(r => ({ ...r, label: r.label + ' (last preview)' }))); }
    return rows;
  };
}

installExportHooks();

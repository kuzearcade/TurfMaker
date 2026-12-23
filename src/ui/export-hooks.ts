/**
 * Hook points around the ROM export, filled in by other subsystems (statically, so the same
 * hooks run in the export worker and on the main thread). The real implementations are
 * registered in ./export-integration.ts (themes: A12, names/artwork: A10).
 *
 * The build itself is src/core/pipeline buildExport (themes, names and artwork included); these hooks
 * now serve the previews: 'themes' in toAssignments (preview images), 'budget' for extra rows in the
 * export dialog. 'identity' is kept for callers that replay the old stages.
 *
 * - themes: adjust each slot assignment before planning (round themes from any course).
 * - identity: after the new P1 is in the ROM set's working copy, write the course name,
 *   yardages and generated artwork for the slot (P1 + C1/C2). ctx.alloc is one P1 free-space
 *   allocator shared by every slot of the build (made from the export report's free pool).
 * - budget: extra rows computed without building (e.g. cached artwork tile usage).
 */
import type { UserAsset } from '../core/model/asset';
import type { Course } from '../core/model/course';
import type { RomSet } from '../core/rom/romset';
import type { FreeSpaceAllocator } from '../core/rom/alloc';
import type { SlotAssignment, ExportIssue, ExportReport } from '../core/export';

export interface BudgetRow { label: string; used: number; total: number; unit: string }
export interface HookResult { issues?: ExportIssue[]; budget?: BudgetRow[] }
export interface IdentityHookContext { report: ExportReport; alloc: FreeSpaceAllocator }

export interface ExportHooks {
  /** THEMES HOOK: return the assignment to plan (may add optional SlotAssignment fields). */
  themes?: (assignment: SlotAssignment, course: Course, rom: RomSet, assets?: ReadonlyMap<string, UserAsset>) => SlotAssignment;
  /** IDENTITY/ARTWORK HOOK: runs after the P1 with the new holes is applied to rom. */
  identity?: (rom: RomSet, slot: number, course: Course, ctx: IdentityHookContext) => HookResult | void;
  /** extra budget rows computed without building (e.g. C-ROM tiles, palettes); shown before Build. */
  budget?: (rom: RomSet, slots: { slot: number; course: Course }[]) => BudgetRow[];
}

export const exportHooks: ExportHooks = {};

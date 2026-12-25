/**
 * Export-patched preview images for the playtest's game view (src/preview PatchedPreview).
 *
 * The game view runs the game's own 68000 code from a P-ROM image. To show custom objects (and
 * the hooks, palettes and tiles they need) exactly as the exported ROM will, the image is built
 * by the export itself: src/core/pipeline buildExport with planOnly for the hole's slot (same
 * bridge options, so the 3D-view lists are regenerated and the custom-object hook table is keyed
 * by the same record addresses as in a real export). The slot gets the course's holes
 * where they convert, the slot's original holes elsewhere (planExport needs 18), so the hole sits
 * at its own number and the keyed tables match. One image per hole edit is cached (a few
 * hundred ms on the first playtest of an edit; nothing when only the ball moves).
 */
import type { RomSet } from '../core/rom/romset';
import type { Course, Hole as ModelHole } from '../core/model/course';
import { readAllCourses, type CourseData } from '../core/course/directory';
import { originalHoleToModel, modelHoleToCore } from '../core/bridge';
import { buildExport as pipelineBuild } from '../core/pipeline';
import { SpriteTiles } from '../core/gfx/sprite-tile';
import { usedAssets, missingAssetIssues } from './export-build';
import { courseAssetRefs, isCustomRef, embeddedAssetMap, type AssetResolve } from './custom-assets';
import type { PatchedPreview, PreviewPorts } from '../preview';
import { objectBehaviour } from '../core/customassets/objects';
import { themeIndex } from '../core/preview/adapt';

const HOLES = 18;
const originals = new WeakMap<RomSet, CourseData[]>();
let cache: { rom: RomSet; key: string; value: PatchedPreview | undefined } | undefined;

/** True when the hole uses anything only an export-patched image shows (custom objects, textures). */
export function needsPatchedImage(h: ModelHole): boolean {
  if (h.objects.some(o => isCustomRef(o.asset))) return true;
  if (isCustomRef(h.theme)) return true;   // custom theme panorama (src/core/themes-custom)
  for (const w of h.terrain) if ((w & 0xc000) === 0x8000) return true;
  return false;
}

function fnv(a: Uint16Array | Uint8Array, seed = 0x811c9dc5): number {
  let x = seed >>> 0;
  for (let i = 0; i < a.length; i++) { x ^= a[i]!; x = Math.imul(x, 0x01000193) >>> 0; }
  return x;
}

/** Content key of everything planExport reads for this hole (other holes are originals). */
function holeKey(h: ModelHole, slot: number, index: number, course: Course): string {
  const rest = { ...h, terrain: undefined };
  const refs = [...courseAssetRefs({ ...course, holes: [h] })].sort();
  return [slot, index, h.width, h.height, fnv(h.terrain).toString(36), JSON.stringify(rest), refs.join(','), course.meta.preferredSlot ?? '', JSON.stringify(course.embeddedAssets?.map(a => a.id) ?? [])].join('|');
}

/**
 * Build (or reuse) the patched image showing course.holes[index] in 'slot'. Undefined when the
 * hole cannot be exported yet (the panel then runs the original image without custom assets).
 */
export function patchedPreview(rom: RomSet, whole: Course, index: number, slot: number): PatchedPreview | undefined {
  // songs change nothing in a picture: leave them out of the key and the plan
  const { song: _s, ...themes } = whole.themes ?? {}, course: Course = { ...whole, ...(whole.themes ? { themes } : {}) };
  const { song: _t, ...h } = course.holes[index] ?? ({} as Partial<ModelHole>) as ModelHole;
  if (!course.holes[index] || index >= HOLES || slot < 0 || slot > 3) return undefined;
  const key = holeKey(h, slot, index, course);
  if (cache && cache.rom === rom && cache.key === key) return cache.value;
  let value: PatchedPreview | undefined;
  try { value = build(rom, course, h, index, slot); } catch (e) { console.warn('patched preview failed', e); value = undefined; }
  cache = { rom, key, value };
  return value;
}

function build(rom: RomSet, course: Course, h: ModelHole, index: number, slot: number): PatchedPreview | undefined {
  let orig = originals.get(rom);
  if (!orig) { orig = readAllCourses(rom.originalP1()); originals.set(rom, orig); }
  const src = orig[slot]!;
  // the other holes: the slot's originals (always convertible), so only this hole can fail
  const holes: ModelHole[] = [];
  for (let i = 0; i < HOLES; i++) {
    if (i === index) { holes.push(h); continue; }
    const m = originalHoleToModel(src.holes[i]!, i + 1, slot);
    try { modelHoleToCore(m); holes.push(m); } catch { return undefined; }
  }
  const one: Course = { ...course, holes };
  const choices = [{ slot, course: one }];
  const assets = usedAssets(choices);
  if (missingAssetIssues(choices, assets).length) return undefined;
  // planOnly changes no ROM file, but the pipeline starts from rom.reset() like every export run
  const r = pipelineBuild(rom, [{ slot, course: one }], assets, { planOnly: true, noZip: true });
  rom.reset();
  const plan = r.plan, a = plan?.assignments.find(x => x.slot === slot);
  const pl = r.report.export?.placements.find(p => p.slot === slot && p.hole === index + 1);
  const core = a?.holes[index];
  if (!r.ok || !plan || !pl || !core) return undefined;
  const c1 = plan.files?.get('200-c1.c1') ?? rom.original('200-c1.c1');
  const c2 = plan.files?.get('200-c2.c2') ?? rom.original('200-c2.c2');
  return { p1: plan.image, tiles: new SpriteTiles(c1, c2), core, holeAddr: pl.addr, holeNumber: index + 1 };
}

/**
 * Playtest hooks for the current course: fill words for texture cells, custom-object collision
 * (course file first, then the library, as the export resolves them) and the patched image for
 * holes that use custom assets (the others keep the original image: nothing to patch).
 */
export function playtestPorts(rom: RomSet, getCourse: () => Course | undefined, slotOf: (h: ModelHole) => number | undefined,
  libraryResolve?: AssetResolve, fillWord?: (surface: number) => number | undefined): Pick<PreviewPorts, 'play' | 'patched'> {
  let embFor: Course | undefined, emb = new Map<string, ReturnType<AssetResolve>>();
  const resolve = (ref: string) => {
    const c = getCourse();
    if (c !== embFor) { embFor = c; emb = c ? embeddedAssetMap(c) : new Map(); }
    return emb.get(ref) ?? libraryResolve?.(ref);
  };
  return {
    play: {
      ...(fillWord ? { fillWord } : {}),
      customObject: ref => {
        const a = resolve(ref);
        if (!a || a.kind !== 'object') return undefined;
        try { return objectBehaviour(a); } catch { return undefined; }
      },
    },
    patched: h => {
      const c = getCourse();
      const i = c ? c.holes.indexOf(h) : -1;
      if (!c || i < 0 || !needsPatchedImage(h)) return undefined;
      // a custom theme's base course comes from the theme patch the export writes, so any slot works
      return patchedPreview(rom, c, i, slotOf(h) ?? themeIndex(h.theme));
    },
  };
}

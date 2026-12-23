/**
 * The game asset catalogue: terrain brushes, hole objects and course themes from all four
 * courses, built at runtime from the user's ROM. Entries carry names and numbers only;
 * pictures are rendered on demand (see src/ui/real-ports.ts).
 *
 * Asset ids (stable across sessions, used in .ntmcourse.xml):
 *   game:<course>/obj/<hex type>     hole object (same form as src/core/bridge)
 *   game:terrain/fill/<surface>      solid ground brush (one per surface)
 *   game:terrain/w/<hex word>        any single terrain word
 *   game:theme/<course>              course backdrop + palettes
 *   game:special/tee | pin | mound   editor-managed markers
 * <course> is usa | germany | japan | australia.
 */
import type { P1Image } from '../rom/p1';
import { readAllCourses } from '../course/directory';
import {
  OBJECT_TYPES, objectTypeInfo, readObjectGraphics, collisionFor, courseTreeType,
  type ObjectTypeInfo, type ObjectGraphics, type CollisionBand,
} from './objects';
import {
  countWordUsage, describeWord, pickFillBrushes, usedByCourses, totalUsage,
  SURFACE_KEYS, SURFACE_LABELS, FAMILY_LABELS, type TerrainWordInfo, type FillBrush, type TerrainFamily,
} from './terrain';
import { readThemes, type ThemeInfo } from './themes';

export const COURSE_KEYS = ['usa', 'germany', 'japan', 'australia'] as const;
export type CourseKey = typeof COURSE_KEYS[number];
export const COURSE_LABELS = ['USA', 'Germany', 'Japan', 'Australia'] as const;

export interface GameObjectEntry {
  id: string;
  course: number;           // course the entry is listed under (its origin)
  type: number;
  name: string;
  info: ObjectTypeInfo;
  graphics: ObjectGraphics;
  /** collision bands when played in the entry's own course slot */
  collision: CollisionBand[];
}

export interface TerrainEntry {
  id: string;
  word: number;
  name: string;
  info: TerrainWordInfo;
  /** courses whose original holes use the word */
  courses: number[];
}

export interface FillEntry extends TerrainEntry { surface: number }

export interface ThemeEntry { id: string; course: number; name: string; info: ThemeInfo }

export function objectAssetId(course: number, type: number): string {
  return 'game:' + COURSE_KEYS[course] + '/obj/' + type.toString(16);
}
export function parseObjectAssetId(id: string): { course: number; type: number } | undefined {
  const m = /^game:([a-z]+)\/obj\/([0-9a-f]{1,2})$/.exec(id);
  if (!m) return undefined;
  const course = (COURSE_KEYS as readonly string[]).indexOf(m[1]!);
  return course < 0 ? undefined : { course, type: parseInt(m[2]!, 16) };
}
export function terrainAssetId(word: number): string { return 'game:terrain/w/' + word.toString(16); }
export function parseTerrainAssetId(id: string): number | undefined {
  const m = /^game:terrain\/w\/([0-9a-f]{1,4})$/.exec(id);
  return m ? parseInt(m[1]!, 16) : undefined;
}

function wordName(info: TerrainWordInfo): string {
  const surf = [...info.surfaces.keys()].sort((a, b) => (info.surfaces.get(b)! - info.surfaces.get(a)!)).map(s => SURFACE_LABELS[s] ?? 'Surface ' + s);
  const base = info.surfaces.size === 1 ? surf[0]! : surf.slice(0, 2).join(' / ');
  return base + ' (' + FAMILY_LABELS[info.family].toLowerCase() + ', 0x' + info.word.toString(16) + ')';
}

export class GameCatalogue {
  readonly objects: GameObjectEntry[] = [];
  readonly terrain = new Map<number, TerrainEntry>();
  readonly fills: FillEntry[] = [];
  readonly themes: ThemeEntry[] = [];
  readonly treeTypes: number[] = [];
  /** max cells per course hole map, for templates */
  private readonly objectById = new Map<string, GameObjectEntry>();

  constructor(private readonly p1: P1Image) {
    const courses = readAllCourses(p1);
    for (let c = 0; c < 4; c++) this.treeTypes.push(courseTreeType(p1, c));
    // objects: one entry per (course, type) the course's holes use, plus types no original hole uses (listed under USA)
    for (const t of OBJECT_TYPES) {
      const owners = t.usedBy.length ? t.usedBy : (t.placeable ? [0] : []);
      for (const c of owners) this.addObject(c, t.type);
    }
    // terrain
    const usage = countWordUsage(courses.map(c => c.holes.map(h => h.map)));
    for (const [word, u] of usage) {
      const info = describeWord(p1, word, u);
      this.terrain.set(word, { id: terrainAssetId(word), word, name: wordName(info), info, courses: usedByCourses(u) });
    }
    for (const f of pickFillBrushes([...this.terrain.values()].map(e => e.info))) this.fills.push(this.fillEntry(f));
    // themes
    for (const th of readThemes(p1)) this.themes.push({ id: 'game:theme/' + COURSE_KEYS[th.course], course: th.course, name: COURSE_LABELS[th.course] + ' theme', info: th });
  }

  private fillEntry(f: FillBrush): FillEntry {
    const e = this.terrain.get(f.word)!;
    return { ...e, id: 'game:terrain/fill/' + (SURFACE_KEYS[f.surface] ?? 's' + f.surface), name: SURFACE_LABELS[f.surface] ?? 'Surface ' + f.surface, surface: f.surface };
  }

  private addObject(course: number, type: number): GameObjectEntry {
    const id = objectAssetId(course, type);
    const have = this.objectById.get(id);
    if (have) return have;
    const info = objectTypeInfo(type);
    const e: GameObjectEntry = { id, course, type, name: info.name, info, graphics: readObjectGraphics(this.p1, type), collision: collisionFor(this.p1, type, course) };
    this.objects.push(e);
    this.objectById.set(id, e);
    return e;
  }

  /** Object entry for any game object id (entries for unlisted course/type pairs are created on demand). */
  object(id: string): GameObjectEntry | undefined {
    const have = this.objectById.get(id);
    if (have) return have;
    const p = parseObjectAssetId(id);
    if (!p || p.type > 0x7f) return undefined;
    return this.addObject(p.course, p.type);
  }

  /** Terrain entry for any word (words unused by the originals are described on demand). */
  terrainWord(word: number): TerrainEntry {
    let e = this.terrain.get(word);
    if (!e) {
      const info = describeWord(this.p1, word);
      e = { id: terrainAssetId(word), word, name: wordName(info), info, courses: [] };
      this.terrain.set(word, e);
    }
    return e;
  }

  /** Most used words of a family, optionally limited to one course. */
  topWords(family: TerrainFamily, limit: number, course?: number): TerrainEntry[] {
    const list = [...this.terrain.values()].filter(e => e.info.family === family && (course === undefined || e.info.usage[course]! > 0));
    list.sort((a, b) => totalUsage(b.info.usage) - totalUsage(a.info.usage) || a.word - b.word);
    return list.slice(0, limit);
  }

  /** The off-course ground word: the most used out-of-bounds fill (used by the eraser). */
  get eraseWord(): number {
    return this.fills.find(f => f.surface === 5)?.word ?? 0;
  }

  /**
   * Collision a tree type gets in a given slot. Trees (4/5/0xA) all collide with the slot
   * course's own tree shape; a hole mixing tree types keeps each tree's look but not its shape.
   */
  collisionInSlot(type: number, slot: number): CollisionBand[] { return collisionFor(this.p1, type, slot); }
}

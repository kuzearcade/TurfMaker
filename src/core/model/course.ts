/**
 * Editor-side course model. Pure data, no game bytes: terrain is stored as the
 * game's 16-bit terrain word values (numbers), objects reference game assets by
 * catalogue id ("game:...") or user/pack assets by id ("user:..." / "pack:...").
 */

export const COURSE_FORMAT_VERSION = 1;
export const HOLES_PER_COURSE = 18;

export type AssetRef = string; // "game:usa/tree/3", "user:<uuid>", "pack:<packId>/<assetId>"

export interface CourseMeta {
  name: string;          // full display name in the editor
  shortName: string;     // in-game short name (limits from docs/format/identity.md)
  label: string;         // country-style label shown instead of "USA" etc.
  author: string;
  description: string;
  licence: string;
  created: string;       // ISO 8601
  modified: string;      // ISO 8601
  editorVersion: string;
  preferredSlot?: 0 | 1 | 2 | 3; // hint only; the slot is chosen at export time
  /** tournament title banners (generated art only); default "<LABEL> OPEN" / "<LABEL> MATCH PLAY" */
  strokeTitle?: string;
  matchTitle?: string;
}

/** Course numbers used by themes: 0 USA, 1 Germany, 2 Japan, 3 Australia. */
export type CourseIndex = 0 | 1 | 2 | 3;

/**
 * Round themes taken from the original courses (see docs/format/themes.md). Undefined = the
 * export slot keeps its own. The round scenery is per hole (Hole.theme).
 */
export interface CourseThemes {
  /** music: one course for every hole, 'holes' = follow each hole's scenery theme, 'custom' = Hole.music */
  music?: CourseIndex | 'holes' | 'custom';
  /** own music on every hole: ref of a 'music' asset (user:/pack:); replaces 'music' */
  song?: string;
  voice?: CourseIndex;
  clubhouse?: CourseIndex;
  /** 'slot' = the export slot's own; undefined = made from the course's own pictures or sky, else the photo of its scenery */
  scorecard?: CourseIndex | 'slot';
}

export interface ArtworkSettings {
  featuredHole: number;            // 1..18
  cameraAngle: number;             // 0..15 (16 steps = 360 degrees)
  overrides: Record<string, AssetRef>; // picture key -> user asset (e.g. "card/photo")
  dither?: 'ordered' | 'none';     // generated art quantisation (default ordered)
}

export interface HoleObject {
  asset: AssetRef;      // what to draw / which behaviour
  type?: number;        // raw game object type when known
  flags: number;
  x: number;            // map units
  y: number;
}

export interface Point { x: number; y: number }

export interface Hole {
  number: number;       // 1..18
  name: string;
  notes: string;
  par: 3 | 4 | 5 | number;
  width: number;        // in map cells
  height: number;
  theme: AssetRef;      // backdrop/palette theme (e.g. "game:theme/usa")
  terrain: Uint16Array; // width*height terrain words, ROW-major (index = y*width + x); the ROM stores them column-major (see src/core/bridge)
  objects: HoleObject[];
  tee: Point;
  pins: Point[];        // up to 8 pin positions
  mounds: Point[];      // height points
  wind: { enabled: boolean };
  /** music course for this hole when CourseThemes.music === 'custom' */
  music?: CourseIndex;
  /** own music on this hole: ref of a 'music' asset; replaces the course's song and music */
  song?: string;
  /** yardage shown in the game (3 digits); undefined = automatic estimate */
  yardage?: number;
  extra?: Record<string, string>; // forward-compatible key/values from newer editors
}

export interface Course {
  formatVersion: number;
  meta: CourseMeta;
  artwork: ArtworkSettings;
  /** optional round themes from the original courses */
  themes?: CourseThemes;
  holes: Hole[];
  /** user assets embedded in the file (asset pack XML fragments), by id */
  embeddedAssets: EmbeddedAsset[];
  /** assets referenced but supplied separately: id -> sha256 */
  assetHashes: Record<string, string>;
}

export interface EmbeddedAsset {
  id: string;
  sha256: string;
  xml: string; // an <asset> element from the .ntmassets.xml schema
}

export function emptyHole(n: number, width = 32, height = 128): Hole {
  return {
    number: n, name: 'Hole ' + n, notes: '', par: 4, width, height,
    theme: 'game:theme/usa', terrain: new Uint16Array(width * height),
    objects: [], tee: { x: 0, y: 0 }, pins: [], mounds: [], wind: { enabled: true },
  };
}

export function emptyCourse(now = new Date().toISOString()): Course {
  return {
    formatVersion: COURSE_FORMAT_VERSION,
    meta: { name: 'New course', shortName: 'NEW', label: 'NEW', author: '', description: '', licence: 'CC-BY-4.0',
      created: now, modified: now, editorVersion: '0.0.1' },
    artwork: { featuredHole: 1, cameraAngle: 0, overrides: {} },
    holes: Array.from({ length: HOLES_PER_COURSE }, (_, i) => emptyHole(i + 1)),
    embeddedAssets: [], assetHashes: {},
  };
}

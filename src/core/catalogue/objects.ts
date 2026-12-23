/**
 * Hole-object types: what each one draws, how it collides, and which course uses it.
 *
 * Everything below is either an address in the program ROM or behaviour read off the
 * game's code (see docs/format/objects.md). Frame pointers and palette bank numbers are
 * read from the user's ROM at runtime by decoding the immediate operand of the handler
 * instruction that loads them, so no game values are stored here.
 *
 * Summary of the engine rules:
 *  - The spawner (0x2D8A) gives every record without flag bit 2 an actor from the handler
 *    table at 0x2DF8 (indexed by type). Types with no handler (0, 1, 2, 6, 8, 0xB, 0xD)
 *    must carry flag bit 2, otherwise the game jumps through an invalid pointer.
 *  - Visibility windows per type come from the extent table at 0x2CBA.
 *  - Collision (obstacle list built by 0x7D96, tested by 0x821A) exists for types 3, 4, 5,
 *    0xA, 0xC and 0xE. The shape list is picked from the table at 0x8662: types 4/5/0xA all
 *    use the shape of the COURSE's tree type (RAM 0x10D4C0, loaded from the word table
 *    0x5A194), not their own type.
 *  - Records of types 4/5/0xA/0xC must be in non-decreasing y order: the obstacle scan stops
 *    at the first one past the ball.
 *  - Palettes are allocated by bank number (0xB9A22), and bank numbers are global, so a
 *    tree from one course draws with the right colours in every course slot.
 */
import type { P1Image } from '../rom/p1';

export type ObjectBehaviour =
  | 'flag'          // pin flag + cup (record 0; position comes from the chosen pin)
  | 'tee'           // tee marker
  | 'tree'          // drawn sprite with collision
  | 'obstacle'      // other drawn sprite with collision (rock pillar)
  | 'decoration'    // drawn, no collision
  | 'height'        // type 6 mound: changes ground height, never drawn
  | 'view-marker'   // hole-view / overview stamps, never spawned as actors
  | 'unknown';

export interface ObjectTypeInfo {
  type: number;
  name: string;
  behaviour: ObjectBehaviour;
  /** Courses (0 USA, 1 Germany, 2 Japan, 3 Australia) whose original holes use the type. */
  usedBy: number[];
  /** Usual flags for a new record of this type (values seen in the originals). */
  defaultFlags: number;
  /** Must the record carry flag bit 2 (no actor)? */
  mustHideActor: boolean;
  /** Can the user place it freely in the editor (flag/tee/mounds are managed separately). */
  placeable: boolean;
  /** CPU address of the instruction "move.l #frame,($2C,a6)" in the handler, and of the palette load. */
  frameInsn?: number;
  paletteInsn?: number;
  /** Second sprite (child actor) drawn with the object, e.g. the cup or a shadow. */
  childFrameInsn?: number;
  /** Index into the collision shape table 0x8662 (bytes), or 'course-tree' for types 4/5/0xA. */
  collision?: number | 'course-tree';
  notes: string;
}

export const OBJECT_HANDLER_TABLE = 0x2df8;
export const OBJECT_EXTENT_TABLE = 0x2cba;
export const COLLISION_SHAPE_TABLE = 0x8662;
export const COURSE_TREE_TYPE_TABLE = 0x5a194;
export const FLAG_WIND_FRAME_TABLE = 0x2d0a;
export const TREE_TYPES = [0x4, 0x5, 0xa] as const;

/** Static knowledge about each type (addresses + behaviour). */
export const OBJECT_TYPES: ObjectTypeInfo[] = [
  { type: 0x0, name: 'Green marker (hole view)', behaviour: 'view-marker', usedBy: [0, 1, 2, 3], defaultFlags: 0x04, mustHideActor: true, placeable: false,
    notes: 'One per hole near the green. Sampled for the flag height and stamped on the hole-view screen (ladder 0x63108).' },
  { type: 0x1, name: 'Scenery marker (hole view)', behaviour: 'view-marker', usedBy: [0, 1, 2, 3], defaultFlags: 0x04, mustHideActor: true, placeable: true,
    notes: 'Stamped on the pre-shot hole-view screen within a narrow band of the aim line (ladder 0x63244); not drawn in play.' },
  { type: 0x2, name: 'Pin marker (hole view)', behaviour: 'view-marker', usedBy: [1, 2], defaultFlags: 0x14, mustHideActor: true, placeable: true,
    notes: 'Picked by pin_marker_set (0x618DC) within 0x4A units of the ball; stamped by ladder 0x634A0.' },
  { type: 0x3, name: 'Pin flag and cup', behaviour: 'flag', usedBy: [0, 1, 2, 3], defaultFlags: 0x02, mustHideActor: false, placeable: false,
    frameInsn: 0x3190, paletteInsn: 0x3188, childFrameInsn: 0x3220, collision: 0,
    notes: 'Always record 0. Drawn at the chosen pin; the flag frame follows the wind (table 0x2D0A).' },
  { type: 0x4, name: 'Round tree (Australia)', behaviour: 'tree', usedBy: [3], defaultFlags: 0x02, mustHideActor: false, placeable: true,
    frameInsn: 0x30da, paletteInsn: 0x30e2, collision: 'course-tree', notes: 'Drawn 14 units higher. Collision shape follows the course tree type.' },
  { type: 0x5, name: 'Conifer (Germany/Japan)', behaviour: 'tree', usedBy: [1, 2], defaultFlags: 0x02, mustHideActor: false, placeable: true,
    frameInsn: 0x30e8, paletteInsn: 0x30f0, collision: 'course-tree', notes: 'Drawn 14 units higher. Collision shape follows the course tree type.' },
  { type: 0x6, name: 'Height mound', behaviour: 'height', usedBy: [0, 1, 2, 3], defaultFlags: 0x06, mustHideActor: true, placeable: false,
    notes: 'Copied into the 2-entry list read by ground_height_query 0x5929A.' },
  { type: 0x7, name: 'Tee marker', behaviour: 'tee', usedBy: [0, 1, 2, 3], defaultFlags: 0x01, mustHideActor: false, placeable: false,
    frameInsn: 0x301c, paletteInsn: 0x3014, childFrameInsn: 0x304c, notes: 'Exactly one per hole. On water-crossing (band) holes a second sprite, the rock platform under the tee, is added.' },
  { type: 0x8, name: 'Overview pin marker (internal)', behaviour: 'view-marker', usedBy: [], defaultFlags: 0x04, mustHideActor: true, placeable: false,
    notes: 'Only built internally by hole_marker_list_add 0x61A9A; never stored in hole data.' },
  { type: 0x9, name: 'Water sparkle', behaviour: 'decoration', usedBy: [], defaultFlags: 0x00, mustHideActor: false, placeable: true,
    paletteInsn: 0x3244, notes: 'Animated twinkle driven by an actor script (0x32DE); not used by the original holes.' },
  { type: 0xa, name: 'Palm tree (USA)', behaviour: 'tree', usedBy: [0], defaultFlags: 0x02, mustHideActor: false, placeable: true,
    frameInsn: 0x30f6, paletteInsn: 0x30fe, collision: 'course-tree', notes: 'Collision shape follows the course tree type.' },
  { type: 0xb, name: 'Marker 0xB (Australia)', behaviour: 'view-marker', usedBy: [3], defaultFlags: 0x06, mustHideActor: true, placeable: true,
    notes: 'No actor; listed on the hole-view screen only. Exact role not settled.' },
  { type: 0xc, name: 'Large conifer with shadow (Germany/Japan)', behaviour: 'tree', usedBy: [1, 2], defaultFlags: 0x02, mustHideActor: false, placeable: true,
    frameInsn: 0x30be, paletteInsn: 0x30b6, childFrameInsn: 0x3088, collision: 0x10, notes: 'Two sprites: the tree (drawn 14 units higher) and a ground sprite.' },
  { type: 0xd, name: 'Marker 0xD', behaviour: 'view-marker', usedBy: [0, 1, 2, 3], defaultFlags: 0x06, mustHideActor: true, placeable: true,
    notes: 'Four per course, no actor; listed on the hole-view screen only. Exact role not settled.' },
  { type: 0xe, name: 'Rock pillar', behaviour: 'obstacle', usedBy: [0, 2, 3], defaultFlags: 0x00, mustHideActor: false, placeable: true,
    frameInsn: 0x2fe4, paletteInsn: 0x2fb0, collision: 0x14, notes: 'Stands in a water band (cliff holes); drawn only when far enough up the screen.' },
];

export function objectTypeInfo(type: number): ObjectTypeInfo {
  return OBJECT_TYPES.find(t => t.type === type) ?? {
    type, name: 'Object type 0x' + type.toString(16), behaviour: 'unknown', usedBy: [], defaultFlags: 0x04,
    mustHideActor: true, placeable: false, notes: 'Unknown type.',
  };
}

/** Decode the immediate long of "move.l #imm,(d16,a6)" (0x2D7C) or "lea imm.l,a0" (0x41F9). */
function readImmLong(p1: P1Image, insn: number): number | undefined {
  const op = p1.u16(insn);
  if (op === 0x2d7c || op === 0x41f9) return p1.u32(insn + 2);
  return undefined;
}
/** Decode a palette bank load: "moveq #imm,d1" (0x72xx) or "move.w #imm,d1" (0x323C). */
function readPaletteImm(p1: P1Image, insn: number): number | undefined {
  const op = p1.u16(insn);
  if ((op & 0xff00) === 0x7200) return op & 0xff;
  if (op === 0x323c) return p1.u16(insn + 2);
  return undefined;
}

export interface CollisionBand { zLow: number; zHigh: number; radius: number; response: number }

export interface ObjectGraphics {
  /** Frame bank address of the main sprite, or undefined when the type is not drawn. */
  frame?: number;
  childFrame?: number;
  /** Palette bank number (index into the bank at 0xAD730). */
  paletteBank?: number;
}

/** Read the frame and palette numbers each handler loads (verifies the opcodes first). */
export function readObjectGraphics(p1: P1Image, type: number): ObjectGraphics {
  const t = objectTypeInfo(type);
  const g: ObjectGraphics = {};
  if (t.frameInsn !== undefined) {
    const v = readImmLong(p1, t.frameInsn);
    if (v !== undefined && v < 0x100000) g.frame = v;
  }
  if (t.childFrameInsn !== undefined) {
    const v = readImmLong(p1, t.childFrameInsn);
    if (v !== undefined && v < 0x100000) g.childFrame = v;
  }
  if (t.paletteInsn !== undefined) g.paletteBank = readPaletteImm(p1, t.paletteInsn);
  return g;
}

/** Handler address for a type, or undefined when the type has none (must not spawn an actor). */
export function objectHandler(p1: P1Image, type: number): number | undefined {
  if (type < 0 || type > 0xe) return undefined;
  const v = p1.u32(OBJECT_HANDLER_TABLE + type * 4);
  return v === 0xffffffff ? undefined : v;
}

/** Collision bands for a shape index (byte offset into the table at 0x8662). Units: map units. */
export function readCollisionShape(p1: P1Image, index: number): CollisionBand[] {
  const out: CollisionBand[] = [];
  let a = p1.u32(COLLISION_SHAPE_TABLE + index);
  for (let i = 0; i < 16; i++, a += 16) {
    if (p1.u32(a) === 0xffffffff) break;
    out.push({ zLow: p1.s32(a) / 65536, zHigh: p1.s32(a + 4) / 65536, radius: p1.s32(a + 8) / 65536, response: p1.u32(a + 12) });
  }
  return out;
}

/** Shape index (into 0x8662) the obstacle builder uses for a course whose tree type is t. */
export function treeShapeIndex(treeType: number): number | undefined {
  return treeType === 4 ? 4 : treeType === 5 ? 8 : treeType === 0xa ? 0xc : undefined;
}

export function courseTreeType(p1: P1Image, course: number): number {
  return p1.u16(COURSE_TREE_TYPE_TABLE + 2 * course);
}

/**
 * Collision bands an object of this type gets when the hole is played in the given course slot.
 * Trees (4/5/0xA) take the slot's tree shape; an empty list means no collision.
 */
export function collisionFor(p1: P1Image, type: number, slotCourse: number): CollisionBand[] {
  const t = objectTypeInfo(type);
  if (t.collision === undefined) return [];
  const idx = t.collision === 'course-tree' ? treeShapeIndex(courseTreeType(p1, slotCourse)) : t.collision;
  return idx === undefined ? [] : readCollisionShape(p1, idx);
}

/** Course and hole data model (see docs/format/course.md). All coordinates are map units: 16 per cell, 4 per yard. */

/** One record of a course table (24 bytes; 19 per course, entry 0 duplicates hole 1's data pointer). */
export interface CourseTableEntry {
  /** CPU address of the hole data block. */
  holePtr: number;
  /** +4: frame pointer (frame bank) used by the hole presentation screens. */
  frameA: number;
  /** +8/+0xA: screen position paired with frameA. */
  ax: number; ay: number;
  /** +0xC: second frame pointer. */
  frameB: number;
  /** +0x10/+0x12 and +0x14/+0x16: two more screen positions. */
  bx: number; by: number;
  cx: number; cy: number;
}

/** 6-byte hole object record {type, flags, x, y}. */
export interface HoleObject {
  type: number;
  /** Raw flag byte. Bit 2: no actor is spawned; bit 3: drawn/tested 12 units lower. Other bits kept verbatim. */
  flags: number;
  x: number;
  y: number;
  /** Editor-only: id of a user/pack asset drawn instead of the type's own sprite (ignored by the serialiser). */
  custom?: string;
}

/** Cup-grid list entry (green outline points used by the hole-overview screen). */
export interface CupGridPoint { x: number; y: number; /** bit 15 of the y word */ flag: boolean; }

/** Distance-marker bracket entry (two words read by distance_marker_scan 0x61B16). */
export interface MarkerEntry { a: number; b: number; }

export interface PinPosition { x: number; y: number; }

export interface Hole {
  /** Header byte 0. Bit 0: three-band tee pad; bit 1: tested by 0x616E8. Kept verbatim. */
  flags: number;
  par: number;
  /** Columns (x cells) - header +0x12. */
  width: number;
  /** Rows (y cells) - header +0x14. */
  height: number;
  /** Terrain words, column-major: index = x * height + y. Values 0..0x7FFF. */
  map: Uint16Array;
  /** Objects in list order. By convention record 0 is the type-3 flag (its x/y are ignored; the pin comes from pins). */
  objects: HoleObject[];
  cupGrid: CupGridPoint[];
  markers: MarkerEntry[];
  /** Exactly 8 candidate pin positions; one is picked per round (table at 0x5A390). */
  pins: PinPosition[];
}

/** Where each part of a parsed block lives in ROM (CPU addresses), plus the block's exact extent. */
export interface HoleLayout {
  start: number;
  rle: number;
  objects: number;
  cupGrid: number;
  markers: number;
  pins: number;
  /** One past the last byte of the block. */
  end: number;
}

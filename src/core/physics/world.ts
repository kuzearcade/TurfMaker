/**
 * Hole world for the physics: terrain lookups, ground height, surfaces and slopes,
 * following the game's routines (see docs/format/physics.md). Map units: 16 per
 * cell, 4 per yard. Ball positions in the simulation are 16.16 yards (the game's
 * ball record unit), so map units = (pos * 4) >> 16.
 */
import type { P1Image } from '../rom/p1';
import { surfaceAt } from '../gfx/surface';

export interface WorldInput {
  /** terrain words, column-major (index = x * height + y), as in src/core/course */
  map: Uint16Array;
  width: number;
  height: number;
  /** type-6 height mound points (map units), at most 2 used by the game */
  mounds: { x: number; y: number }[];
  /** water-crossing band (map-unit y range) or null */
  band: { yLo: number; yHi: number } | null;
  /** pin (map units) */
  pin: { x: number; y: number };
  /** objects that collide (map units) with their collision bands (src/core/catalogue collisionFor) */
  obstacles?: Obstacle[];
}

export interface Obstacle { type: number; x: number; y: number; flags?: number; bands?: { zLow: number; zHigh: number; radius: number }[] }

export class HoleWorld {
  readonly map: Uint16Array;
  readonly width: number;
  readonly height: number;
  readonly mounds: { x: number; y: number }[];
  readonly band: { yLo: number; yHi: number } | null;
  readonly pin: { x: number; y: number };
  readonly obstacles: Obstacle[];
  private readonly surfCache = new Map<number, number>();

  constructor(readonly p1: P1Image, w: WorldInput) {
    this.map = w.map; this.width = w.width; this.height = w.height;
    this.mounds = w.mounds.slice(0, 2); this.band = w.band; this.pin = w.pin;
    this.obstacles = w.obstacles ?? [];
  }

  /** Raw map word at map units (map_cell_query 0x59312), clamped to the map. */
  word(xu: number, yu: number): number {
    let cx = xu >> 4, cy = yu >> 4;
    if (cx < 0) cx = 0; if (cy < 0) cy = 0;
    if (cx >= this.width) cx = this.width - 1;
    if (cy >= this.height) cy = this.height - 1;
    return this.map[cx * this.height + cy] ?? 0;
  }

  /** Ground height word at map units (0x5929A): mounds, water band. */
  heightWord(xu: number, yu: number): number {
    const b = this.band;
    if (b && yu <= b.yHi && yu >= b.yLo) {
      return (this.word(xu, yu) & 0x1fff) === 0x12af ? 0 : -0xd55;
    }
    for (const m of this.mounds) {
      const dx = Math.abs(m.x - xu), dy = Math.abs(m.y - yu);
      if (dx >= 0xa0 || dy >= 0xa0) continue;
      const d = Math.floor(Math.hypot(dx, dy));
      if (d >= 0xa0) return 0;
      if (d <= 0x80) return 0x100;
      return (0xa0 - d) * 8;
    }
    return 0;
  }

  /** Ground height in 16.16 yards at a ball position (0x460A). */
  groundAt(bx: number, by: number): number {
    const h = this.heightWord(toUnits(bx), toUnits(by));
    return (h << 16) >> 6;
  }

  /** Surface class at map units (terrain_type_query 0x5B980, height offsets ignored). */
  surfaceUnits(xu: number, yu: number): number {
    const b = this.band;
    const w = this.word(xu, yu) & 0x1fff;
    if (b && yu <= b.yHi && yu >= b.yLo && w !== 0x12af) return 7;
    const key = w * 256 + (yu & 15) * 16 + (xu & 15);
    let s = this.surfCache.get(key);
    if (s === undefined) { s = surfaceAt(this.p1, w, xu & 15, yu & 15); this.surfCache.set(key, s); }
    return s;
  }

  surfaceAt(bx: number, by: number): number { return this.surfaceUnits(toUnits(bx), toUnits(by)); }

  /** Bounce/roll direction byte (0x5933E): 0..15 on sloped art-page cells, 0xFF elsewhere. */
  bounceDir(bx: number, by: number): number {
    const w = this.word(toUnits(bx), toUnits(by)) & 0x1fff;
    if (w < 0xd00 || w > 0xfff) return 0xff;
    const b = w & 0xff, lo = b & 15;
    if (b >= 0x90) return 0x18 - (b >> 4);
    if (b >= 0x80 || b < 0x10) return lo >= 7 ? 8 : 0;
    return b >> 4;
  }

  /** Green slope byte (0x981A): direction in the high nibble, strength in bits 0-1; -1 off the green cells. */
  slopeByte(bx: number, by: number): number {
    const xu = toUnits(bx), yu = toUnits(by);
    const w = (this.word(xu, yu) & 0x1fff) - 0x500;
    if (w < 0 || w >= 0x600) return -1;
    let i = w * 4;
    if (xu & 8) i += 1;
    if (yu & 8) i += 2;
    return this.p1.u8(0x9862 + i) & 0xf3;
  }

  pinF(): { x: number; y: number } { return { x: this.pin.x * 0x4000, y: this.pin.y * 0x4000 }; }
}

/** 16.16 yards -> map units (the game's lsl #2 / swap). */
export function toUnits(v: number): number { return Math.floor((v * 4) / 65536); }
/** map units -> 16.16 yards */
export function fromUnits(u: number): number { return u * 0x4000; }

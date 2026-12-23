/**
 * Playtest round logic (no DOM): ball position, strokes, club choice, wind, shot execution,
 * penalties and hole-out, on top of the ported physics. Map units: 16 per cell, 4 per yard.
 */
import type { P1Image } from '../rom/p1';
import { ShotTables, launch, step, PUTTER_SLOT, type BallState } from '../physics/sim';
import type { HoleWorld } from '../physics/world';
import { worldFor, type PlayHole } from './adapt';

export const FULL_POWER = 0x60;       // swing power index giving the table's ~1.0 factor
export const FULL_PUTT_POWER = 0x23;
export const PERFECT_ACCURACY = 0x11;
export const SURFACE_LABELS: Record<number, string> = {
  0: 'Fairway', 1: 'Rough', 2: 'Heavy rough', 3: 'Green', 4: 'Tee', 5: 'Out of bounds', 6: 'Water hazard', 7: 'Water', 8: 'Hard ground', 0xb: 'Bunker',
};

export interface ShotResult { carry: number; total: number; surface: number; penalty: string | null; holed: boolean; frames: number }

export interface RoundOptions { golfer?: number; pin?: number; wind?: { dir: number; strength: number } | null; slotCourse?: number; band?: { yLo: number; yHi: number } | null; seed?: number }

const unitsToF = (u: number) => Math.round(u * 0x4000);
const fToUnits = (f: number) => f / 0x4000;

export class Round {
  readonly tables: ShotTables;
  readonly world: HoleWorld;
  golfer: number;
  ball: { x: number; y: number };     // map units, at rest
  strokes = 0;
  aim: number;                         // radians, 0 = up the map (-y), clockwise
  slot = 0;
  curve = 4;
  wind: { dir: number; strength: number };
  lie = 4;
  holed = false;
  last: ShotResult | null = null;
  flight: BallState | null = null;
  path: { x: number; y: number; z: number }[] = [];
  private origin = { x: 0, y: 0 };
  private rng: number;

  constructor(readonly p1: P1Image, readonly hole: PlayHole, opt: RoundOptions = {}) {
    this.tables = new ShotTables(p1);
    this.golfer = opt.golfer ?? 0;
    this.world = worldFor(p1, hole, opt.pin ?? 0, opt.slotCourse ?? hole.theme, opt.band ?? null);
    this.rng = (opt.seed ?? 12345) >>> 0;
    this.wind = opt.wind === null ? { dir: 0, strength: 0 } : opt.wind ?? { dir: this.rand(16), strength: this.rand(9) };
    this.ball = { ...hole.tee };
    this.aim = 0;
    this.aimAtPin();
    this.autoClub();
  }
  private rand(n: number): number { this.rng = (Math.imul(this.rng, 1103515245) + 12345) >>> 0; return (this.rng >>> 16) % n; }

  get pin(): { x: number; y: number } { return this.world.pin; }
  /** distance to the pin in yards */
  get toPin(): number { return Math.hypot(this.pin.x - this.ball.x, this.pin.y - this.ball.y) / 4; }
  get putting(): boolean { return this.lie === 3; }
  bag() { return this.tables.bag(this.golfer); }
  aimAtPin(): void { this.aim = Math.atan2(this.pin.x - this.ball.x, -(this.pin.y - this.ball.y)); }
  /** aim angle in 16ths of a turn (for the perspective view) */
  get aim16(): number { let a = (this.aim / (Math.PI * 2)) * 16; a %= 16; return a < 0 ? a + 16 : a; }

  /** Longest club that does not overshoot the pin; the putter on the green. */
  autoClub(): void {
    this.lie = this.world.surfaceUnits(Math.floor(this.ball.x), Math.floor(this.ball.y));
    if (this.strokes === 0) this.lie = 4;
    if (this.lie === 3) { this.slot = PUTTER_SLOT; return; }
    const d = this.toPin, bag = this.bag().filter(b => b.slot !== PUTTER_SLOT);
    const fit = bag.filter(b => b.yards <= d + 5);
    this.slot = (fit[0] ?? bag[bag.length - 1]!).slot;
  }

  /** Start a shot: power 0..1, accuracy -1..1 (0 = perfect). */
  swing(power: number, accuracy = 0): void {
    if (this.holed || this.flight) return;
    const putt = this.slot === PUTTER_SLOT;
    const full = putt ? FULL_PUTT_POWER : FULL_POWER;
    const p = Math.max(0, Math.min(full, Math.round(power * full)));
    const acc = Math.max(0, Math.min(0x22, Math.round(PERFECT_ACCURACY + accuracy * PERFECT_ACCURACY)));
    this.origin = { ...this.ball };
    const b = launch(this.tables, this.world, {
      golfer: this.golfer, bagSlot: this.slot, power: p, accuracy: acc, curve: this.curve,
      windDir: this.wind.dir, windStrength: this.wind.strength,
      aim: { x: Math.round(Math.sin(this.aim) * 0x10000), y: Math.round(-Math.cos(this.aim) * 0x10000) },
      lie: this.lie, putting: putt,
    }, { x: unitsToF(this.ball.x), y: unitsToF(this.ball.y) });
    this.flight = b;
    this.path = [{ x: this.ball.x, y: this.ball.y, z: 0 }];
    this.strokes++;
  }

  /** Advance the flying ball by n frames; returns true while it is still moving. */
  tick(n = 1): boolean {
    const b = this.flight;
    if (!b) return false;
    for (let i = 0; i < n; i++) {
      const moving = step(this.tables, this.world, b, { putting: this.slot === PUTTER_SLOT });
      this.path.push({ x: fToUnits(b.x), y: fToUnits(b.y), z: fToUnits(b.z - b.ground) });
      if (!moving || b.frame > 4000) { this.finish(b); return false; }
    }
    return true;
  }

  /** current ball position in map units (z above ground) */
  get ballNow(): { x: number; y: number; z: number } {
    const b = this.flight;
    return b ? { x: fToUnits(b.x), y: fToUnits(b.y), z: fToUnits(b.z - b.ground) } : { ...this.ball, z: 0 };
  }

  private finish(b: BallState): void {
    const end = { x: fToUnits(b.x), y: fToUnits(b.y) };
    let surface = this.world.surfaceUnits(Math.floor(end.x), Math.floor(end.y));
    let landing: { x: number; y: number } | null = null;
    for (let i = 1; i < this.path.length; i++) if (this.path[i]!.z <= 0.01 && this.path[i - 1]!.z > 0.01) { landing = this.path[i]!; break; }
    const carry = landing ? Math.hypot(landing.x - this.origin.x, landing.y - this.origin.y) / 4 : 0;
    const total = Math.hypot(end.x - this.origin.x, end.y - this.origin.y) / 4;
    let penalty: string | null = null;
    if (b.surface === 6 || b.surface === 7) surface = b.surface;
    if (surface === 6) {
      // hazard: drop on dry ground where the ball last was before reaching the water, +1
      penalty = 'Water hazard: +1, drop';
      this.strokes++;
      let drop = this.origin;
      for (let i = this.path.length - 1; i >= 0; i--) {
        const p = this.path[i]!, s = this.world.surfaceUnits(Math.floor(p.x), Math.floor(p.y));
        if (s !== 6 && s !== 7 && s !== 5) { drop = { x: p.x, y: p.y }; break; }
      }
      // step back a few units toward the origin so the drop is clear of the edge
      const dx = this.origin.x - drop.x, dy = this.origin.y - drop.y, dl = Math.hypot(dx, dy);
      this.ball = dl > 8 ? { x: drop.x + (dx / dl) * 8, y: drop.y + (dy / dl) * 8 } : { ...drop };
    } else if (surface === 7 || surface === 5) {
      penalty = surface === 5 ? 'Out of bounds: +1, replay' : 'Water: +1, replay';
      this.strokes++;
      this.ball = { ...this.origin };
    } else this.ball = end;
    this.holed = b.holed;
    if (this.holed) this.ball = { ...this.pin };
    this.last = { carry, total, surface, penalty, holed: this.holed, frames: b.frame };
    this.flight = null;
    if (!this.holed) { this.aimAtPin(); this.autoClub(); if (penalty && this.strokes === 1) this.lie = 4; }
  }

  /** Play a shot to completion (tests, artgen). */
  playShot(power: number, accuracy = 0): ShotResult {
    this.swing(power, accuracy);
    while (this.tick(60)) { /* run */ }
    return this.last!;
  }

  /** Score name relative to par. */
  scoreName(): string {
    const d = this.strokes - this.hole.par;
    if (this.strokes === 1) return 'Hole in one!';
    return ({ [-3]: 'Albatross', [-2]: 'Eagle', [-1]: 'Birdie', 0: 'Par', 1: 'Bogey', 2: 'Double bogey' } as Record<number, string>)[d] ?? (d > 0 ? '+' + d : String(d));
  }
}

/**
 * Ball simulation ported from the game's shot code (our own TypeScript; see
 * docs/format/physics.md for the routine-by-routine mapping). Every table is read
 * from the user's ROM through P1Image. Units: 16.16 yards; velocities are per 16
 * frames (the game adds v >> 4 per frame).
 */
import type { P1Image } from '../rom/p1';
import { fmul, imul, Trig, flen, fdiv } from './fixed';
import { HoleWorld } from './world';

export const PUTTER_SLOT = 0x0d;
const DRAG = 0x1d0;
const GRAVITY = 0xa000;
const SURFACE_TABLE = 0x7346;

export interface ShotInput {
  golfer: number;        // player record +1 (0..3)
  subIndex?: number;     // player record +3 (normally 0)
  bagSlot: number;       // 0..12 clubs, 13 putter
  power: number;         // 0x106FE6
  accuracy: number;      // 0x106FE8 (0x11 = dead centre)
  curve: number;         // 0..8, 4 = straight
  windDir: number;       // 0..15
  windStrength: number;  // 0..15
  aim: { x: number; y: number }; // aim unit vector, 16.16
  lie: number;           // surface class at the ball before the shot
  accuracyResult?: number; // 0 perfect, 1 / 2 miss (2 zeroes the shot)
  bend?: number;         // 0x102D29
  putting?: boolean;     // shot kind negative (putt engine), defaults to bagSlot == putter
  teeHeight?: number;    // 16.16 yards added on the tee (lie 4)
}

export interface BallState {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  speed: number; ux: number; uy: number;
  roll: number; roll2: number; spin: number; lift: number;
  windX: number; windY: number; windH: number;
  ground: number;
  flags: number;        // bit 0 rolling, bit 1 motion over
  bounces: number;
  surface: number;
  bend: number;
  landingCoeff: number;
  holed: boolean;
  frame: number;
  hitCooldown: number;
  hits: number;
}

export function emptyBall(): BallState {
  return { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, speed: 0, ux: 0, uy: 0, roll: 0, roll2: 0, spin: 0, lift: 0,
    windX: 0, windY: 0, windH: 0x10000, ground: 0, flags: 0, bounces: 0, surface: 0, bend: 0, landingCoeff: 0x10000, holed: false, frame: 0, hitCooldown: 0, hits: 0 };
}

export interface SurfaceParams { landing: number; restitution: number; spinBite: number; friction: number }

/** Per-golfer shot tables, read from the ROM (pointer tables used by the launch helpers). */
export class ShotTables {
  readonly trig: Trig;
  constructor(readonly p1: P1Image) { this.trig = new Trig(p1); }
  private ptr(table: number, golfer: number): number { return this.p1.u32(table + golfer * 4); }
  /** club launch angle, 12-bit (0x5304) */
  angle(g: number, slot: number): number { return this.p1.u16(this.ptr(0x5330, g) + slot * 2); }
  /** club base speed 16.16 (0x53F0) */
  base(g: number, slot: number): number { return this.p1.s32(this.ptr(0x5410, g) + slot * 4); }
  /** accuracy error terms (0x52F0 / 0x52FA) */
  errLo(g: number, slot: number): number { return this.p1.s32(this.ptr(0x5038, g) + slot * 8); }
  errHi(g: number, slot: number): number { return this.p1.s32(this.ptr(0x5038, g) + slot * 8 + 4); }
  /** power factor (0x5578) */
  powerFactor(g: number, slot: number, power: number): number {
    if (slot === PUTTER_SLOT) return this.p1.s32(0x5c2a + power * 4);
    return this.p1.s32(this.ptr(0x55b2, g) + (power >> 1) * 4);
  }
  /** launch scale a / b (0x5DBE / 0x5DD0) chosen by golfer, sub-index + lie, slot */
  private scaleAddr(g: number, sub: number, lie: number, slot: number): number {
    const t = this.ptr(0x5e16, g);
    return this.p1.u32(t + ((sub + lie) & 0xffff) * 4) + slot * 4;
  }
  scaleA(g: number, sub: number, lie: number, slot: number): number { return this.scale(g, sub, lie, slot, 0); }
  scaleB(g: number, sub: number, lie: number, slot: number): number { return this.scale(g, sub, lie, slot, 2); }
  private scale(g: number, sub: number, lie: number, slot: number, off: number): number {
    try {
      const a = this.scaleAddr(g, sub, lie, slot);
      if (a >= 0x200000) return 0x10000;
      return (this.p1.u16(a + off) << 16) >> 10;
    } catch { return 0x10000; }
  }
  surface(s: number): SurfaceParams {
    const a = SURFACE_TABLE + (s & 0xf) * 16;
    return { landing: this.p1.s32(a), restitution: this.p1.s32(a + 4), spinBite: this.p1.s32(a + 8), friction: this.p1.s32(a + 12) };
  }
  /** Bag record {distance x4, club type} per golfer (pointer table 0x8318E). */
  bag(g: number): { slot: number; yards: number; clubType: number }[] {
    const base = this.p1.u32(0x8318e + g * 4);
    const out = [];
    for (let i = 0; i < 14; i++) out.push({ slot: i, yards: this.p1.u16(base + i * 4) / 4, clubType: this.p1.u16(base + i * 4 + 2) });
    return out;
  }
}

/** shot_launch (0x4CBE): fill a ball state from the locked swing inputs. */
export function launch(t: ShotTables, world: HoleWorld, s: ShotInput, start: { x: number; y: number }): BallState {
  const b = emptyBall();
  const g = s.golfer, slot = s.bagSlot, sub = s.subIndex ?? 0;
  const ang = t.angle(g, slot);
  const base = t.base(g, slot);
  const pf = t.powerFactor(g, slot, s.power);
  const acc = 0x11 - s.accuracy;
  b.bend = s.bend ?? 0;
  if (slot === PUTTER_SLOT) b.flags |= 1;
  // horizontal speed
  let d = fmul(acc << 16, t.errLo(g, slot)) >> 6;
  let v = -t.trig.cos(ang) - d;
  v = imul(v, 0x40);
  v = fmul(v, base); v = fmul(v, pf); v = fmul(v, t.scaleA(g, sub, s.lie, slot));
  b.speed = v;
  b.vx = fmul(s.aim.x, v);
  b.vy = fmul(s.aim.y, v);
  // vertical speed
  d = fmul((acc << 16) >> 6, t.errHi(g, slot));
  let vz = t.trig.sin(ang) + d;
  vz = imul(vz, 0x40);
  vz = fmul(vz, base); vz = fmul(vz, pf); vz = fmul(vz, t.scaleB(g, sub, s.lie, slot));
  b.vz = vz >> 1;
  // roll terms
  let r = ((s.curve - 4 + acc * 4) << 16) + (ang << 16);
  if (r < 0) r = 0;
  b.roll = fmul(r, pf);
  b.roll2 = b.bend === 1 ? b.roll * 3 : b.bend === 2 ? 0 : b.roll;
  // side spin and lift
  b.spin = -fmul(fmul(fmul((s.curve - 4) << 16, b.speed), 0x28e), 0x1555);
  let l = ((s.curve - 4 + (acc >> 1)) << 16) + (ang << 16);
  l = fmul(l, 0x3dd) + 0x8000;
  l = fmul(fmul(fmul(l, b.speed), 0x28e), 0xa000);
  b.lift = l < 0 ? 0 : l;
  // wind
  b.windX = imul(t.trig.sin(s.windDir << 8), s.windStrength);
  b.windY = imul(t.trig.cos(s.windDir << 8), s.windStrength);
  b.x = start.x; b.y = start.y;
  b.z = world.groundAt(b.x, b.y); b.ground = b.z;
  // On the tee the ball starts slightly raised (observed in MAME: 0x25C0 = 0.147 yd, from the
  // player record height); off the tee it starts on the ground.
  if (s.lie === 4) b.z += s.teeHeight ?? 0x25c0;
  if (s.accuracyResult === 2) { b.vx = 0; b.vy = 0; b.lift = 0; b.roll = 0; b.roll2 = 0; b.spin = 0; }
  b.surface = s.lie;
  return b;
}

/** vec2_normalize (0x74C0). */
function normalize(b: BallState): void {
  b.speed = flen(b.vx, b.vy);
  b.ux = 0; b.uy = 0;
  if (b.speed === 0) return;
  b.ux = Math.max(-0x10000, Math.min(0x10000, fdiv(b.vx, b.speed)));
  b.uy = Math.max(-0x10000, Math.min(0x10000, fdiv(b.vy, b.speed)));
}

/**
 * Obstacle hit (approximation of the actor collision bands at 0x8662): inside a band's radius
 * and height range the horizontal velocity is reversed and damped. Units: map units.
 */
function collide(w: HoleWorld, b: BallState): void {
  if (b.hitCooldown > 0) { b.hitCooldown--; return; }
  const bx = (b.x * 4) / 65536, by = (b.y * 4) / 65536, bz = (b.z * 4) / 65536;
  for (const o of w.obstacles) {
    if (!o.bands) continue;
    const dx = bx - o.x, dy = by - o.y; // the raised flag only moves the picture (0x828A reads the plain position)
    for (const band of o.bands) {
      if (bz < band.zLow || bz > band.zHigh) continue;
      if (dx * dx + dy * dy > band.radius * band.radius) continue;
      b.vx = -(b.vx >> 2); b.vy = -(b.vy >> 2); b.spin = 0; b.lift = 0;
      b.hitCooldown = 8; b.hits++;
      return;
    }
  }
}

/** airborne_velocity_update (0x75AA). */
function airborne(b: BallState): void {
  normalize(b);
  let w = 0x10000;
  if (b.z < b.ground + 0x40000) w = 0;
  else if (b.z <= 0x200000) w = (b.z >> 8) + 0xc000;
  b.windH = w;
  b.vx += fmul(b.spin, b.uy) - fmul(DRAG, b.vx - fmul(b.windX, w));
  b.vy -= fmul(b.spin, b.ux) + fmul(DRAG, b.vy - fmul(b.windY, w));
  b.lift -= fmul(b.lift, DRAG);
  b.vz += b.lift - GRAVITY;
}

export interface SimOptions { putting?: boolean }

/** The per-frame ball driver (0x5AD44 without the actor bookkeeping). Returns false once motion is over. */
export function step(t: ShotTables, w: HoleWorld, b: BallState, opt: SimOptions = {}): boolean {
  if (b.flags & 2) return false;
  if (b.frame === 0 && !(b.flags & 1)) { b.frame++; airborne(b); return true; } // the ball actor's first tick only updates velocity
  b.frame++;
  // ball_integrate_xy (0x7446)
  if (b.flags & 1) {
    // rolling: in the recorded shots the friction of the frame is already applied to the step
    rollStep(t, w, b, opt.putting ?? false);
    if (b.flags & 2) return false;
    b.x += b.vx >> 4; b.y += b.vy >> 4;
    clamp(w, b);
    return !(b.flags & 2);
  }
  b.x += b.vx >> 4; b.y += b.vy >> 4; b.z += b.vz >> 4;
  if (w.obstacles.length) collide(w, b);
  if (!(b.flags & 1)) {
    landingCheck(t, w, b);
    if (b.flags & 2) return false;
    if (!(b.flags & 1)) airborne(b);
  } else {
    rollStep(t, w, b, opt.putting ?? false);
  }
  clamp(w, b);
  return !(b.flags & 2);
}

function clamp(w: HoleWorld, b: BallState): void {
  const lo = 0x20 * 0x4000;
  const hx = ((w.width - 2) * 16 - 1) * 0x4000, hy = ((w.height - 2) * 16 - 1) * 0x4000;
  if (b.x < lo || b.y < lo || b.x > hx || b.y > hy) {
    b.x = Math.max(lo, Math.min(hx, b.x)); b.y = Math.max(lo, Math.min(hy, b.y));
    b.flags |= 2;
  }
}

/** Landing test and response (0x76BC .. 0x7846), without the 16-step sweep. */
function landingCheck(t: ShotTables, w: HoleWorld, b: BallState): void {
  const g = w.groundAt(b.x, b.y);
  const near = b.z <= g + 0x140000 || b.z < 0;
  if (!near) { if (g <= b.z && g !== b.ground) b.ground = g; return; }
  b.ground = g;
  if (b.z > g && b.vz >= 0) return;
  // motion sweep (0x7EBA): 16 sub-steps of v >> 8 from the previous position
  const px = b.x - (b.vx >> 4), py = b.y - (b.vy >> 4), pz = b.z - (b.vz >> 4);
  let k = 0;
  for (let i = 1; i <= 16; i++) {
    const sx = px + ((b.vx * i) >> 8), sy = py + ((b.vy * i) >> 8), sz = pz + ((b.vz * i) >> 8);
    if (sz <= w.groundAt(sx, sy)) { k = i; b.x = sx; b.y = sy; break; }
  }
  if (k === 0) return;               // no contact this frame
  const gc = w.groundAt(b.x, b.y);
  b.z = gc;
  let dir = w.bounceDir(b.x, b.y);
  b.surface = w.surfaceAt(b.x, b.y);
  if (b.surface === 6 || b.surface === 7) { b.flags |= 2; return; } // water: game drops/replays the ball
  if (b.surface === 8 && (w.word(Math.floor(b.x * 4 / 65536), Math.floor(b.y * 4 / 65536)) & 0x1f80) === 0x1280) dir = Math.floor(Math.random() * 16);
  if (dir <= 0xf) { b.bend = 0; bounce(t, b, dir); } else b.vz = -b.vz;
  const sp = t.surface(b.surface);
  b.landingCoeff = sp.landing;
  b.vx = fmul(b.vx, sp.landing); b.vy = fmul(b.vy, sp.landing); b.spin = fmul(b.spin, sp.landing);
  b.vz = fmul(sp.restitution, b.vz);
  b.lift = 0;
  if (dir > 0xf) rollTransfer(t, b, sp);
  // 0x8076: finish the frame with the new velocity
  const rest = 16 - k;
  b.x += (b.vx * rest) >> 8; b.y += (b.vy * rest) >> 8; b.z += (b.vz * rest) >> 8;
  const g2 = w.groundAt(b.x, b.y);
  if (b.z < g2) b.z = g2;
  if (b.surface !== 8) b.bounces++;
  if (b.bounces >= 5 || b.vz <= 0x20000) { b.flags |= 1; b.vz = 0; b.z = g2; }
}

/** ball_landing_deflect (0x7C78): reflect about the slope normal of direction dir. */
function bounce(t: ShotTables, b: BallState, dir: number): void {
  const a = dir << 8;
  const ny = t.trig.cos(a), nx = t.trig.sin(a);
  const amt = -2 * (fmul(fmul(b.vx, nx), 0x727c) + fmul(fmul(b.vy, ny), 0x727c) + fmul(b.vz, 0xe4f9));
  b.vx += fmul(fmul(nx, 0x727c), amt);
  b.vy += fmul(fmul(ny, 0x727c), amt);
  if (b.surface === 8) b.vz = -b.vz; else b.vz += fmul(amt, 0xe4f9);
}

/** ball_roll_spin_transfer (0x7A22). */
function rollTransfer(t: ShotTables, b: BallState, sp: SurfaceParams): void {
  void t;
  const amt = fmul((-b.roll2) >> 8, sp.spinBite);
  b.vx += fmul(amt, b.ux); b.vy += fmul(amt, b.uy);
  const proj = fmul(b.vx, b.ux) + fmul(b.vy, b.uy);
  if (proj <= 0) {
    if (b.bend === 1) {
      b.roll = -b.roll; b.roll2 = -b.roll2;
      if (proj === 0) { b.roll = 0; b.roll2 = 0; b.spin = 0; b.vx = 0; b.vy = 0; }
    } else { b.roll = 0; b.roll2 = 0; b.spin = 0; b.vx = 0; b.vy = 0; }
  }
  b.roll = fmul(b.roll, b.landingCoeff); b.roll2 = fmul(b.roll2, b.landingCoeff);
}

/** Roll step (0x95AA / 0x964A) including the green slope force (0xB06A). */
function rollStep(t: ShotTables, w: HoleWorld, b: BallState, putting: boolean): void {
  b.windX = 0; b.windY = 0;
  normalize(b);
  b.ground = w.groundAt(b.x, b.y);
  b.z = b.ground;
  b.surface = w.surfaceAt(b.x, b.y);
  if (b.surface === 6 || b.surface === 7) { b.flags |= 2; return; }
  let f = t.surface(b.surface).friction;
  if (putting && b.surface !== 3) f = 0xc000;
  b.vx = fmul(b.vx, f); b.vy = fmul(b.vy, f);
  let onSlope = false;
  if (b.surface === 3) {
    const s = w.slopeByte(b.x, b.y);
    if (s >= 0 && (s & 0xf)) {
      const force = t.p1.u16(0xb062 + (s & 0xf) * 2);
      const a = (s & 0xf0) << 4;
      b.vx += fmul(t.trig.sin(a), force); b.vy += fmul(t.trig.cos(a), force);
    }
  } else {
    const dir = w.bounceDir(b.x, b.y);
    if (dir <= 0xf) {
      const a = dir << 8;
      b.vx += fmul(t.trig.sin(a), 0x2000); b.vy += fmul(t.trig.cos(a), 0x2000);
      onSlope = true;
    }
  }
  const pin = w.pinF();
  const dist = flen(pin.x - b.x, pin.y - b.y);
  // cup capture (simplified putt engine): slow enough over the cup
  if (dist <= (putting ? 0x6000 : 0x3000) && flen(b.vx, b.vy) < 0x30000) { b.holed = true; b.flags |= 2; b.vx = 0; b.vy = 0; return; }
  if (onSlope) return;
  if (Math.abs(b.vx) <= 0x4000 && Math.abs(b.vy) <= 0x4000 && b.vz <= 0) {
    b.flags |= 2; b.vx = 0; b.vy = 0; b.vz = 0;
  }
}

/** Run a whole shot; returns the per-frame path. */
export function simulate(t: ShotTables, w: HoleWorld, b: BallState, opt: SimOptions = {}, maxFrames = 3000): { x: number; y: number; z: number }[] {
  const path = [{ x: b.x, y: b.y, z: b.z }];
  for (let i = 0; i < maxFrames && step(t, w, b, opt); i++) path.push({ x: b.x, y: b.y, z: b.z });
  path.push({ x: b.x, y: b.y, z: b.z });
  return path;
}

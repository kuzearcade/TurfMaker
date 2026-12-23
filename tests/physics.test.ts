// Synthetic-only tests of the physics port (no ROM data: tables are made up here).
import { P1Image } from '../src/core/rom/p1';
import { fmul, fdiv, Trig, HoleWorld, ShotTables, launch, simulate, emptyBall, step, toUnits, fromUnits } from '../src/core/physics';

function blankP1(): P1Image { return P1Image.fromFile(new Uint8Array(0x200000)); }

/** Synthetic quarter-wave table at 0xF78 in the layout the game's routine reads (index 0x400 - a). */
function withTrig(p: P1Image): P1Image {
  for (let i = 0; i <= 0x400; i++) p.w32(0xf78 + i * 4, Math.round(Math.sin((i / 0x400) * Math.PI / 2) * 0x10000));
  return p;
}

/** Minimal synthetic shot tables: one golfer, one club, made-up numbers. */
function withShotTables(p: P1Image): P1Image {
  const put = (table: number, data: number) => p.w32(table, data);
  put(0x5330, 0x1000); p.w16(0x1000, 0x100);                       // angle (22.5 deg)
  put(0x5410, 0x1100); p.w32(0x1100, 0x10000);                     // base speed 1.0
  put(0x5038, 0x1200); p.w32(0x1200, 0); p.w32(0x1204, 0);         // no accuracy error
  put(0x55b2, 0x1300); for (let i = 0; i < 0x40; i++) p.w32(0x1300 + i * 4, 0x10000); // power factor 1.0
  put(0x5e16, 0x1400); for (let l = 0; l < 16; l++) p.w32(0x1400 + l * 4, 0x1500);
  p.w16(0x1500, 0x400); p.w16(0x1502, 0x400);                       // launch scales 1.0
  // surface table: every class rolls with friction 0.97, lands at 0.7 / 0.6
  for (let s = 0; s < 12; s++) { p.w32(0x7346 + s * 16, 0xb333); p.w32(0x734a + s * 16, 0x9999); p.w32(0x734e + s * 16, 0x8000); p.w32(0x7352 + s * 16, 0xf852); }
  return p;
}

function flatWorld(p: P1Image, w = 32, h = 200): HoleWorld {
  return new HoleWorld(p, { map: new Uint16Array(w * h), width: w, height: h, mounds: [], band: null, pin: { x: w * 8, y: 64 } });
}

describe('fixed point helpers', () => {
  it('multiplies 16.16 with sign handling like the game (truncate magnitude)', () => {
    expect(fmul(0x18000, 0x20000)).toBe(0x30000);
    expect(fmul(-0x18000, 0x20000)).toBe(-0x30000);
    expect(fmul(-1, 0x8000)).toBe(0); // magnitude truncation, not floor
    expect(fdiv(0x30000, 0x20000)).toBe(0x18000);
  });
  it('sine/cosine follow the quarter table with the game quadrant rules', () => {
    const t = new Trig(withTrig(blankP1()));
    expect(Math.abs(t.sin(0x400))).toBeCloseTo(0x10000, -1);
    expect(t.sin(0)).toBeCloseTo(0, -1);
    expect(Math.abs(t.cos(0))).toBeCloseTo(0x10000, -1);
    expect(t.cos(0)).toBe(-t.cos(0x800));
    expect(t.sin(0x400)).toBe(-t.sin(0xc00));
  });
  it('converts yards 16.16 to map units', () => {
    expect(toUnits(fromUnits(123))).toBe(123);
    expect(toUnits(0x10000)).toBe(4);
  });
});

describe('hole world', () => {
  it('decodes bounce directions of sloped art cells', () => {
    const p = blankP1();
    const map = new Uint16Array(4 * 4);
    map[0] = 0xd35; map[1] = 0xd95; map[2] = 0xd0a; map[3] = 0x1000;
    const w = new HoleWorld(p, { map, width: 4, height: 4, mounds: [], band: null, pin: { x: 0, y: 0 } });
    const at = (cx: number, cy: number) => w.bounceDir(fromUnits(cx * 16 + 4), fromUnits(cy * 16 + 4));
    expect(at(0, 0)).toBe(3);
    expect(at(0, 1)).toBe(0x18 - 9);
    expect(at(0, 2)).toBe(8);
    expect(at(0, 3)).toBe(0xff);
  });
  it('raises the ground near a mound point and lowers it in the water band', () => {
    const p = blankP1();
    const w = new HoleWorld(p, { map: new Uint16Array(32 * 32), width: 32, height: 32, mounds: [{ x: 200, y: 200 }], band: { yLo: 400, yHi: 440 }, pin: { x: 0, y: 0 } });
    expect(w.heightWord(200, 200)).toBe(0x100);
    expect(w.heightWord(200, 200 + 0x90)).toBe((0xa0 - 0x90) * 8);
    expect(w.heightWord(100, 420)).toBe(-0xd55);
    expect(w.groundAt(fromUnits(200), fromUnits(200))).toBe(4 * 0x10000);
  });
});

describe('shot simulation (synthetic tables)', () => {
  it('launches, flies, bounces and comes to rest', () => {
    const p = withShotTables(withTrig(blankP1()));
    const t = new ShotTables(p), w = flatWorld(p);
    const b = launch(t, w, { golfer: 0, bagSlot: 0, power: 0x30, accuracy: 0x11, curve: 4, windDir: 0, windStrength: 0, aim: { x: 0, y: -0x10000 }, lie: 0 }, { x: fromUnits(256), y: fromUnits(3000) });
    expect(b.vz).toBeGreaterThan(0);
    expect(b.vy).toBeLessThan(0);
    const path = simulate(t, w, b);
    const end = path[path.length - 1]!;
    expect(b.flags & 2).toBe(2);
    expect(end.y).toBeLessThan(fromUnits(3000));
    expect(Math.max(...path.map(q => q.z))).toBeGreaterThan(0);
    expect(Math.abs(end.x - fromUnits(256))).toBeLessThan(0x100); // straight shot stays on line
  });
  it('side spin bends the flight', () => {
    const p = withShotTables(withTrig(blankP1()));
    const t = new ShotTables(p), w = flatWorld(p);
    const shot = (curve: number) => {
      const b = launch(t, w, { golfer: 0, bagSlot: 0, power: 0x30, accuracy: 0x11, curve, windDir: 0, windStrength: 0, aim: { x: 0, y: -0x10000 }, lie: 0 }, { x: fromUnits(256), y: fromUnits(3000) });
      simulate(t, w, b); return b.x - fromUnits(256);
    };
    expect(Math.sign(shot(2))).toBe(-Math.sign(shot(6)));
  });
  it('rolling friction decays speed', () => {
    const p = withShotTables(withTrig(blankP1()));
    const t = new ShotTables(p), w = flatWorld(p);
    const b = emptyBall(); b.x = fromUnits(256); b.y = fromUnits(2000); b.vy = -0x80000; b.flags = 1;
    step(t, w, b); const v1 = -b.vy; step(t, w, b); const v2 = -b.vy;
    expect(v2).toBeLessThan(v1);
    expect(v2 / v1).toBeCloseTo(0xf852 / 0x10000, 3);
  });
});

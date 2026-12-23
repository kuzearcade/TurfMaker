/**
 * Game-accurate behind-the-golfer view: runs the game's own view builders (hole_screen_build
 * 0x61304 and its children) from the user's P-ROM on the ViewMachine, then the timer-interrupt
 * raster handlers for one frame, and returns the resulting sprite VRAM, palettes and per-line
 * register writes. src/core/preview/lspc.ts turns that into pixels.
 *
 * The inputs are our own models (hole data, ball, aim target, pin); nothing from the game is
 * stored here. Addresses are documented in docs/format/preview.md.
 */
import { ViewMachine } from './machine';
import type { P1Image } from '../rom/p1';
import type { Hole } from '../course/types';
import { serializeHole } from '../course/hole';
import type { RasterWrite } from './lspc';
import { readPaletteRequestList, bankPaletteWords, rgb5ToGameWord, PALETTE_BANK_COUNT, PERSPECTIVE_PALETTE_LIST_ADDR } from '../gfx/palette';

/** RAM addresses (work RAM, CPU address space) used as builder inputs. */
const RAM = {
  playerRecord: 0x107004,
  playerPtr: 0x107076,
  holePtr: 0x10707a,
  viewAngle: 0x107080,
  /** aim turn rate while the stick is held (-2..2) */
  turnRate: 0x106fea,
  mapContext: 0x107086,
  mapShadow: 0x1070a2,
  lie: 0x106fd6,
  course: 0x10d4b8,
  hole: 0x10d4bc,
  pin: 0x10d4c2,
  band: 0x10d4d2,
  chainA: 0x10d606,
  chainB: 0x10d608,
  nearestMound: 0x10eb7e,
  aim: 0x10eb9c,
  irqHandler: 0x102ea8,
} as const;

/** Where the serialized hole block goes in emulated RAM (the builders never write there). */
const HOLE_BASE = 0x10c000;
/** Scratch actor blocks for the child routines. */
const ACTOR_A = 0x10f500, ACTOR_B = 0x10f600;

/** Game routines run by the view builder (P-ROM addresses). */
export const VIEW_ROUTINES = {
  holeScreenBuild: 0x61304,
  teeLookup: 0x5a3a6,
  moundList: 0x5926c,
  treeType: 0x5a182,
  aimVector: 0xbd3c,
  nearestMound: 0x621ec,
  /** ground_height_query: d0 = x, d1 = y (map units) -> d0 = height */
  groundHeight: 0x5929a,
  markerSpawn: 0x62450,
  rasterSetup: 0x6367e,
  rasterFrame: 0x63816,
  rasterVblank: 0x63828,
  bandRows: 0x63f86,
  actorSpawn: 0x4c6,
  actorWait: 0x54a,
  actorKill: 0x598,
  vblankRegister: 0xd510,
  /** palette request-list loader (A0 = list); applied directly to palette RAM here */
  paletteLoad: 0xb9bde,
  /** per-frame sprite list reset and the vblank list-to-SCB builder */
  spriteListReset: 0x6f2,
  spriteListBuild: 0x788,
  /** vblank upload of the buffered SCB2-4 words written by the list builder */
  spriteUpload: 0x5d8,
} as const;

/** Actor pool used for the object actors (64 blocks of 0x60 bytes). */
const POOL = 0x100280, POOL_BLOCK = 0x60, POOL_COUNT = 64;
/** Palette-slot allocator state: free count, queue index, queue bytes, slot table. */
const PALQ = { free: 0x102fc2, index: 0x102fc4, queue: 0x102ec2, table: 0x1037c8, slots: 40, first: 0x40 } as const;

function initActorPool(m: ViewMachine, parent: number): void {
  for (let k = 0; k < POOL_COUNT; k++) {
    const b = POOL + k * POOL_BLOCK;
    for (let i = 0; i < POOL_BLOCK; i += 2) m.ww(b + i, 0);
    m.wl(b + 8, k + 1 < POOL_COUNT ? b + POOL_BLOCK : 0xffffffff);
  }
  m.wl(0x102080, POOL);
  // parent actor: an empty child ring
  for (let i = 0; i < POOL_BLOCK; i += 2) m.ww(parent + i, 0);
  m.wl(parent + 4, parent); m.wl(parent + 8, parent);
}

function initPaletteSlots(m: ViewMachine): void {
  m.ww(PALQ.free, PALQ.slots); m.ww(PALQ.index, 0);
  for (let k = 0; k < PALQ.slots; k++) { m.wb(PALQ.queue + k, k); for (let i = 0; i < 32; i += 2) m.ww(PALQ.table + k * 32 + i, 0); }
}

function applyPaletteSlots(m: ViewMachine, p1: P1Image): void {
  for (let k = 0; k < PALQ.slots; k++) {
    const e = PALQ.table + k * 32;
    if (!m.rw(e + 6)) continue;
    const addr = m.rl(e + 2);
    const bank = (addr - 0xad730) / 64;
    if (bank >= 0 && bank < PALETTE_BANK_COUNT && Number.isInteger(bank)) m.pal.set(bankPaletteWords(p1, bank), (PALQ.first + k) * 16);
    else if (addr >= 0xad730 && addr + 64 <= p1.bytes.length + 0x100000 && (addr & 1) === 0) {
      // a palette outside the original bank list (a custom object's, placed by the export in free
      // space): same 4-byte RGB555 entries, converted with the game's own table
      const words: number[] = [];
      for (let i = 0; i < 16; i++) words.push(rgb5ToGameWord(p1, { r: p1.u8(addr + 4 * i), g: p1.u8(addr + 4 * i + 1), b: p1.u8(addr + 4 * i + 2) }));
      m.pal.set(words, (PALQ.first + k) * 16);
    }
  }
}

function applyPaletteList(m: ViewMachine, p1: P1Image, list: number): void {
  for (const { slot, bank } of readPaletteRequestList(p1, list)) {
    if (slot > 0xff) continue;
    if (bank < PALETTE_BANK_COUNT) { m.pal.set(bankPaletteWords(p1, bank), slot * 16); continue; }
    // a palette the export placed past the original bank (custom theme panoramas): the game reads
    // 0xAD730 + bank * 64 for any bank number; same 4-byte RGB555 entries
    const addr = 0xad730 + bank * 64;
    if (addr + 64 > p1.bytes.length + 0x100000) continue;
    const words: number[] = [];
    for (let i = 0; i < 16; i++) words.push(rgb5ToGameWord(p1, { r: p1.u8(addr + 4 * i), g: p1.u8(addr + 4 * i + 1), b: p1.u8(addr + 4 * i + 2) }));
    m.pal.set(words, slot * 16);
  }
}

export interface GameViewInput {
  /** course slot 0-3 (backdrop, ground set, tree type) */
  course: number;
  /** hole number 1-18 (only used for keyed tables) */
  hole: number;
  /** hole data (map, objects, outline "cupGrid", crossings "markers", pins) */
  data: Hole;
  /** ball position in map units */
  ball: { x: number; y: number };
  /** point the view looks at (map units); the game aims at the pin or the player's target */
  target: { x: number; y: number };
  /** pin in play */
  pin: { x: number; y: number };
  /** lie code (4 tee, 0 fairway, 1 rough ...); default: 4 when the ball is on the tee, else 0 */
  lie?: number;
  /** water band y range of this hole (sunken crossing), if any */
  band?: { yLo: number; yHi: number } | null;
  /**
   * View angle (0x1000 per turn) when the player has turned the aim away from the target the
   * ground was built for; the ground is not rebuilt, only scrolled (as in the game).
   */
  viewAngle?: number;
  /**
   * CPU address of this hole's block in the P-ROM image the machine runs (an export-patched
   * image, src/core/export planExport). The builders then read the block from there, as in the
   * game, so ROM-side patches keyed by object record address (custom objects) apply. Default:
   * the block is serialized into work RAM.
   */
  holeAddr?: number;
}

export interface GameViewState {
  vram: Uint16Array;
  pal: Uint16Array;
  writes: RasterWrite[];
  /** view angle (0x1000 per turn) */
  angle: number;
  /** aim unit vector (16.16 components c, s) */
  aim: { c: number; s: number };
  /** instructions executed */
  instructions: number;
  machine: ViewMachine;
  /** object actors run for the frame, and any that failed in the interpreter */
  actors: number;
  actorErrors: string[];
}

/** LSPC timer model: counts 384 pixel clocks per line, 264 lines per frame. */
const CLOCKS_PER_LINE = 384, LINES = 264, FIRST_VISIBLE_REL = 40;

export function buildGameView(p1: P1Image, input: GameViewInput, opt: { machine?: ViewMachine; vblankOffset?: number; maxTurn?: number } = {}): GameViewState {
  const m = opt.machine ?? new ViewMachine(p1);
  m.ram.fill(0); m.vram.fill(0); m.pal.fill(0); m.vramAddr = 0; m.vramMod = 1; m.spawned = [];
  m.cpu.count = 0;
  const { data } = input;
  // hole block without its RLE map (the builders read the decoded map shadow instead)
  if (input.holeAddr !== undefined) m.wl(RAM.holePtr, input.holeAddr);
  else {
    const stub: Hole = { ...data, width: 1, height: 1, map: new Uint16Array(1) };
    const block = serializeHole(stub, HOLE_BASE);
    m.ram.set(block, HOLE_BASE - 0x100000);
    m.wl(RAM.holePtr, HOLE_BASE);
  }
  // decoded map shadow (column-major words), row count at context + 0xC
  const cells = data.width * data.height;
  if (RAM.mapShadow + cells * 2 <= HOLE_BASE) {
    for (let i = 0; i < cells; i++) m.ww(RAM.mapShadow + i * 2, data.map[i]! & 0xffff);
  }
  m.ww(RAM.mapContext + 0xc, data.height);
  // player record
  m.wl(RAM.playerPtr, RAM.playerRecord);
  m.wl(RAM.playerRecord + 4, Math.round(input.ball.x * 65536));
  m.wl(RAM.playerRecord + 8, Math.round(input.ball.y * 65536));
  m.ww(RAM.course, input.course);
  m.ww(RAM.hole, input.hole);
  m.ww(RAM.pin, input.pin.x); m.ww(RAM.pin + 2, input.pin.y);
  m.wl(RAM.pin + 4, input.pin.x << 16 >>> 2); m.wl(RAM.pin + 8, input.pin.y << 16 >>> 2);
  const band = input.band;
  m.ww(RAM.band, band ? band.yLo : 0xffff); m.ww(RAM.band + 2, band ? band.yHi : 0xffff);
  m.ww(RAM.chainA, 0); m.ww(RAM.chainB, 0xc4);
  // sprite setup done elsewhere in the game: no shrink anywhere, and the two 32-sprite ground
  // chains (after the first sprite of each) glued to their leader with the sticky bit
  m.vram.fill(0x0fff, 0x8000, 0x8200);
  for (const lead of [1, 0xc5]) for (let k = 1; k < 32; k++) m.vram[0x8200 + lead + k] = 0x40;
  m.stubs.clear();
  m.stubs.set(VIEW_ROUTINES.actorSpawn, (mm) => { mm.spawned.push(mm.cpu.a[1]! >>> 0); });
  m.stubs.set(VIEW_ROUTINES.actorWait, null);
  m.stubs.set(VIEW_ROUTINES.actorKill, null);
  m.stubs.set(VIEW_ROUTINES.paletteLoad, (mm) => applyPaletteList(mm, p1, mm.cpu.a[0]! >>> 0));
  applyPaletteList(m, p1, PERSPECTIVE_PALETTE_LIST_ADDR);
  let vblankFn = 0;
  m.stubs.set(VIEW_ROUTINES.vblankRegister, (mm) => { vblankFn = mm.cpu.a[0]! >>> 0; });
  m.cpu.a[7] = 0x10f300;
  // the game's own loaders
  m.call(VIEW_ROUTINES.teeLookup);
  m.call(VIEW_ROUTINES.moundList);
  m.call(VIEW_ROUTINES.treeType);
  const tee = { x: m.rw(0x10d4d8), y: m.rw(0x10d4da) };
  const onTee = Math.abs(tee.x - input.ball.x) < 24 && Math.abs(tee.y - input.ball.y) < 24;
  // ball height above the base ground (raised tee mounds, sunken band): the game's own query
  m.call(VIEW_ROUTINES.groundHeight, { d: [Math.round(input.ball.x) & 0xffff, Math.round(input.ball.y) & 0xffff] });
  m.ww(RAM.playerRecord + 0xc, m.cpu.d[0]! & 0xffff);
  m.ww(RAM.lie, input.lie ?? (onTee ? 4 : 0));
  // aim vector from ball to target (game routine), view angle in 1/4096 turns
  m.call(VIEW_ROUTINES.aimVector, { d: [0, 0, Math.round(input.target.x * 65536) | 0, Math.round(input.target.y * 65536) | 0] });
  const c = (m.rl(RAM.aim) | 0) / 65536, s = (m.rl(RAM.aim + 4) | 0) / 65536;
  const angle = (Math.round(Math.atan2(c, -s) * 4096 / (2 * Math.PI)) + 0x1000) & 0xfff;
  m.ww(RAM.viewAngle, angle);
  m.wl(RAM.nearestMound, 0xffffffff);
  m.call(VIEW_ROUTINES.nearestMound);
  // sprite lists, sprite ranges (round constants), actor pool and palette slots
  m.ww(0x102e48, 0); m.ww(0x102e4a, 0x20); m.ww(0x102e4c, 0xe4); m.ww(0x102e4e, 0xc4); m.ww(0x102e50, 0xe4); m.ww(0x102e52, 0x20);
  m.call(VIEW_ROUTINES.spriteListReset);
  const PARENT = 0x10f400;
  initActorPool(m, PARENT);
  initPaletteSlots(m);
  // the build itself; its own children are recorded by the spawn stub and run below, and the
  // object actors are spawned afterwards through the real spawn helper
  const spawnStub = m.stubs.get(VIEW_ROUTINES.actorSpawn);
  m.stubs.set(VIEW_ROUTINES.markerSpawn, null);
  m.cpu.a[6] = PARENT;
  m.call(VIEW_ROUTINES.holeScreenBuild);
  m.stubs.delete(VIEW_ROUTINES.markerSpawn);
  m.stubs.delete(VIEW_ROUTINES.actorSpawn);
  m.cpu.a[6] = PARENT;
  m.call(VIEW_ROUTINES.markerSpawn);
  m.stubs.set(VIEW_ROUTINES.actorSpawn, spawnStub ?? null);
  // children: raster setup (+ its first frame) and the band rows
  m.cpu.a[6] = ACTOR_A; m.call(VIEW_ROUTINES.rasterSetup);
  m.cpu.a[6] = ACTOR_A; m.call(VIEW_ROUTINES.rasterFrame);
  m.cpu.a[6] = ACTOR_B; m.call(VIEW_ROUTINES.bandRows);
  if (vblankFn) m.call(vblankFn);
  // one frame of the object actors (trees, flag, markers): each queues its frame into the
  // sprite list, which the game's list builder then turns into SCB entries
  const actorErrors: string[] = [];
  const seen = new Set<number>();
  const runActors = (): void => {
    m.call(VIEW_ROUTINES.spriteListReset);
    seen.clear();
    for (let a = m.rl(PARENT + 8) >>> 0, guard = 0; a !== PARENT && guard < POOL_COUNT * 2; a = m.rl(a + 8) >>> 0, guard++) {
      if (seen.has(a) || a < 0x100000 || a >= 0x110000) break;
      seen.add(a);
      const handler = m.rl(a) >>> 0;
      m.cpu.a[6] = a; m.cpu.a[7] = 0x10f300;
      try { m.call(handler, {}, 200000); } catch (e) { if (actorErrors.length < 8) actorErrors.push(handler.toString(16) + ': ' + (e as Error).message); }
    }
  };
  runActors();
  // turning the aim: the game keeps the built ground; while the stick is held it moves the
  // view angle by the turn rate (1 or 2 units a frame) and its per-frame code shears the ground
  // rows, streams backdrop columns and slides the object sprites. Replayed frame by frame.
  if (input.viewAngle !== undefined) {
    let delta = (((input.viewAngle - angle) & 0xfff) + 0x800) % 0x1000 - 0x800;
    delta = Math.max(-(opt.maxTurn ?? 0x400), Math.min(opt.maxTurn ?? 0x400, delta));
    while (delta !== 0) {
      const rate = Math.abs(delta) >= 2 ? 2 * Math.sign(delta) : Math.sign(delta);
      m.ww(RAM.turnRate, rate & 0xffff);
      m.ww(RAM.viewAngle, (m.rw(RAM.viewAngle) + rate) & 0xfff);
      for (const act of [ACTOR_A, ACTOR_B]) {
        const h = m.rl(act) >>> 0;
        if (h > 0x400 && h < 0x100000) { m.cpu.a[6] = act; m.cpu.a[7] = 0x10f300; m.call(h); }
      }
      if (vblankFn) m.call(vblankFn);
      runActors();
      delta -= rate;
    }
    m.ww(RAM.turnRate, 0);
  }
  applyPaletteSlots(m, p1);
  m.call(VIEW_ROUTINES.spriteListBuild);
  m.call(VIEW_ROUTINES.spriteUpload);
  const writes = runRasterFrame(m, opt.vblankOffset ?? 0);
  return { vram: m.vram, pal: m.pal, writes, angle, aim: { c, s }, instructions: m.cpu.count, machine: m, actors: seen.size, actorErrors };
}

/**
 * Emulate one frame of the LSPC timer interrupt starting at vblank. Mode bits (0x3C0006):
 * 0x10 interrupt enable, 0x20 load the counter when the reload low word is written, 0x40 load
 * it at vblank, 0x80 reload when it expires. Returns the VRAM writes with the visible row they
 * take effect on.
 */
export function runRasterFrame(m: ViewMachine, vblankOffset = 0): RasterWrite[] {
  const writes: RasterWrite[] = [];
  let now = 0;                 // clocks since vblank
  let counter = -1;            // clocks until the next interrupt (-1 = stopped)
  const frame = LINES * CLOCKS_PER_LINE;
  let reload = m.timer >>> 0;
  if (m.lspcMode & 0x40) counter = reload + 1 + vblankOffset;
  // intercept timer and VRAM writes while handlers run
  const w16 = m.w16.bind(m);
  m.w16 = (a: number, v: number) => {
    if (a >= 0x3c0000 && a < 0x3e0000) {
      const r = a & 0xe;
      if (r === 2) writes.push({ row: Math.ceil(now / CLOCKS_PER_LINE + 0.2) - FIRST_VISIBLE_REL, addr: m.vramAddr, value: v });
      w16(a, v);
      if (r === 0xa || r === 8) { reload = m.timer >>> 0; if (r === 0xa && (m.lspcMode & 0x20)) counter = reload + 1; }
      return;
    }
    w16(a, v);
  };
  try {
    for (let guard = 0; guard < 2000; guard++) {
      if (counter < 0 || now + counter >= frame) break;
      now += counter;
      counter = (m.lspcMode & 0x80) ? reload + 1 : -1;
      const h = m.rl(RAM.irqHandler);
      if (!(m.lspcMode & 0x10) || !h) continue;
      now += 40; // handler entry latency (~ a few microseconds)
      m.call(h);
      if (counter > 0) counter -= 40;
    }
  } finally {
    m.w16 = w16;
  }
  return writes;
}

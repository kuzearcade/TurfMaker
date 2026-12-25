/**
 * Ground colours of the two full-screen pictures around a hole (docs/format/custom-themes.md):
 * - the clubhouse picture of the pre-round ranking screen ("FINAL DAY START"): a lawn strip, the house and a group of
 *   trees, each a sprite with a palette of its own, in front of the course's original sky;
 * - the golfer's reaction screen after a hole: a tile map with one palette for the scenery and one for the lawn.
 * The ground is that of the current hole: the first hole to be played on the ranking screen, the hole just finished on
 * the reaction screen. Lawns, trees and hills follow the ground; on snow the house also gets
 * a second sprite with snow on its roof, cut at export from the roof of the user's own ROM picture.
 */
import type { P1Image } from '../rom/p1';
import { readBankPalette, type Rgb5Color } from '../gfx/palette';
import { parseFrame, type Frame } from '../gfx/frame';
import { buildFrame, frameToIndexed, TileBudgetError, type TilePool } from '../artgen/frame-build';
import type { IndexedImage } from '../artgen/indexed';
import { Asm, D, A, abs, idx, imm, inc, dec, disp } from '../patches/asm';
import { CodeBuf } from '../patches/m68k';
import { COURSE_INDEX } from '../patches/theme-hook';
import { groundColour, groundPalette, isGrass, isSnowy, nightColour, otherColour, pickGround, type GroundKind, type PatchSite } from './ground';
import { leafColour } from './ground-trees';

const LIST_LOADER = 0xb9bde, PALETTE_ALLOC = 0xb9a22, SPAWN_CHILD = 0x4c6, SPRITE_FROM_RECORD = 0x73760;
/** Per-slot frame and palette words of the house, and of the trees beside it (rewritten when a course picks another clubhouse). */
export const HOUSE_FRAMES = 0x78ba8, HOUSE_PALETTES = 0x78bc8, HOUSE_TREE_PALETTES = 0x78bd0;
/** Sprite record of the lawn strip: {u32 frame, u16 x, u16 y, u16 key, u16 palette}. */
export const LAWN_RECORD = 0x78b38;
/** Reaction screen: scenery list per slot (one {slot, bank} each) and the lawn's list, the same for all. */
export const POSE_LISTS = 0x7ba5c, POSE_LAWN_LIST = 0x7ba6c;
/** The house sits at this place with key 0x102 (trees 0x101, golfer from 0x116); the snow goes right in front of it. */
const HOUSE_X = 0xe8, HOUSE_Y = 0x15b, ROOF_KEY = 0x103;

// ---- colours -----------------------------------------------------------------------------------

const same = (a: Rgb5Color, b: Rgb5Color) => a.r === b.r && a.g === b.g && a.b === b.b;
const isLeaf = (c: Rgb5Color) => c.g > c.r && c.g > c.b;

/** Leaves under snow: dark shades stay as they are, lighter ones turn into snow. */
export function snowLeaf(c: Rgb5Color): Rgb5Color {
  if (c.g < 8) return { ...c };
  const t = Math.min(1, (c.g - 8) / 14), mix = (a: number, b: number) => Math.round(a + (b - a) * t);
  return { r: mix(13, 31), g: mix(17, 31), b: mix(22, 31) };
}

/** The bit of lawn drawn with the house: the one green of its palette without any blue. */
export function houseLawnIndex(pal: readonly Rgb5Color[]): number {
  return pal.findIndex((c, i) => i > 0 && isGrass(c) && c.b === 0);
}

/** Leaves and wooded hills on this ground. Desert as on the course; on dry grass halfway, a whole screen of autumn leaves looks like a fire. */
export function pictureLeaf(kind: GroundKind, c: Rgb5Color): Rgb5Color {
  if (kind === 'snow') return snowLeaf(c);
  if (kind === 'moonlit') return nightColour(leafColour(kind, c));
  const l = leafColour(kind, c), mid = (a: number, b: number) => (a + b) >> 1;
  return kind === 'dry' ? { r: mid(l.r, c.r), g: mid(l.g, c.g), b: mid(l.b, c.b) } : l;
}

/** The sky of the reaction screen by night. */
const nightSky = (c: Rgb5Color): Rgb5Color => ({ r: Math.round(c.r * 0.28), g: Math.round(c.g * 0.32), b: Math.round(c.b * 0.5) });

export interface PaletteSwap { bank: number; palette: Rgb5Color[] }

/** Palettes to swap on a hole with this ground; 'image' holds the clubhouses and scenery the slots really use. */
export function houseGround(base: P1Image, image: P1Image, kind: GroundKind): { swaps: PaletteSwap[]; lawn: Rgb5Color[] } {
  const swaps = new Map<number, Rgb5Color[]>();
  const put = (bank: number, palette: Rgb5Color[] | undefined) => { if (palette) swaps.set(bank, palette); };
  let lawnGreen: Rgb5Color | undefined;
  for (let s = 0; s < 4; s++) {
    const bank = image.u16(HOUSE_PALETTES + 2 * s), pal = readBankPalette(base, bank), k = houseLawnIndex(pal);
    if (k < 0) continue;
    lawnGreen ??= pal[k]!;
    put(bank, pal.map((c, i) => i === k ? groundColour(kind, c) : i ? otherColour(kind, c) : { ...c }));
  }
  for (let s = 0; s < 4; s++) {
    const bank = image.u16(HOUSE_TREE_PALETTES + 2 * s);
    put(bank, readBankPalette(base, bank).map((c, i) => {
      if (!i) return { ...c };
      if (lawnGreen && same(c, lawnGreen)) return groundColour(kind, c);
      return isLeaf(c) ? pictureLeaf(kind, c) : otherColour(kind, c);
    }));
    {
      const scene = base.u16(base.u32(POSE_LISTS + 4 * s) + 2);
      put(scene, readBankPalette(base, scene).map((c, i) => i && isLeaf(c) ? pictureLeaf(kind, c) : i && kind === 'moonlit' ? nightSky(c) : { ...c }));
    }
  }
  const poseLawn = base.u16(POSE_LAWN_LIST + 2);
  put(poseLawn, groundPalette(kind, readBankPalette(base, poseLawn), isLeaf));
  const strip = readBankPalette(base, base.u16(LAWN_RECORD + 10));
  return { swaps: [...swaps].map(([bank, palette]) => ({ bank, palette })), lawn: groundPalette(kind, strip) ?? strip };
}

// ---- snow on the roof ----------------------------------------------------------------------------

/** Our own outlines of the four roofs, in pixels of the house picture (top left = 0,0), and which shades belong to them. */
type Poly = readonly (readonly [number, number])[];
interface Roof { areas: readonly Poly[]; holes: readonly Poly[]; shade: (c: Rgb5Color) => boolean }
const box = (x0: number, y0: number, x1: number, y1: number): Poly => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const cool = (c: Rgb5Color) => c.b > c.r;
const ROOFS: readonly Roof[] = [
  // orange shingles, used for nothing else
  { areas: [box(0, 0, 176, 58)], holes: [], shade: c => c.r - c.b >= 13 },
  // slate roof with dormers, the lower right wing and the bay window
  { areas: [[[32, 17], [49, 17], [22, 45], [32, 33]], [[66, 17], [126, 17], [148, 40], [90, 40]], [[126, 23], [154, 23], [169, 41], [146, 41]], box(66, 54, 92, 62)],
    holes: [[[97, 18], [106, 26], [106, 33], [90, 33], [90, 26]], [[117, 18], [126, 26], [126, 33], [110, 33], [110, 26]], box(148, 27, 156, 38)], shade: cool },
  // hipped roof above the eaves, without the window band near its ridge
  { areas: [[[40, 20], [138, 20], [161, 35], [15, 35]]], holes: [box(72, 20, 104, 28)], shade: c => c.g > c.r },
  // main roof beside the gable, porch and pavilion
  { areas: [[[42, 4], [102, 4], [129, 19], [15, 19]], [[124, 32], [128, 32], [138, 41], [124, 41]], [[150, 23], [164, 37], [137, 37]]],
    holes: [[[71, 3], [90, 12], [90, 20], [55, 20], [55, 12]]], shade: c => c.g > c.r },
];

function inside(p: Poly, x: number, y: number): boolean {
  let r = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i]!, [xj, yj] = p[j]!;
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) r = !r;
  }
  return r;
}

/** Snow shades, dark to light (index 0 transparent). */
export const SNOW_PALETTE: readonly Rgb5Color[] = [[0, 0, 0], [15, 19, 25], [19, 23, 28], [24, 27, 30], [28, 29, 31], [31, 31, 31]]
  .concat(Array.from({ length: 10 }, () => [31, 31, 31])).map(([r, g, b]) => ({ r: r!, g: g!, b: b! }));

/** Roof snow of a snowy ground. */
export const roofPalette = (kind: GroundKind): Rgb5Color[] => SNOW_PALETTE.map((c, i) => i && kind === 'moonlit' ? nightColour(c) : { ...c });

/** Snow in the shape of the roof: the roof's own light and shade, in five snow shades. Undefined when nothing matches. */
export function roofSnow(img: IndexedImage, pal: readonly Rgb5Color[], course: number): IndexedImage | undefined {
  const roof = ROOFS[course]; if (!roof) return undefined;
  const light = (c: Rgb5Color) => c.r * 3 + c.g * 6 + c.b;
  const shades = pal.map((c, i) => ({ c, i })).filter(x => x.i && roof.shade(x.c)).sort((a, b) => light(a.c) - light(b.c));
  const px = new Uint8Array(img.px.length), hit: number[] = [];
  const count = new Map<number, number>();
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const o = y * img.width + x, v = img.px[o]!;
    if (!v || !shades.some(s => s.i === v)) continue;
    const at = (p: Poly) => inside(p, x + 0.5, y + 0.5);
    if (!roof.areas.some(at) || roof.holes.some(at)) continue;
    hit.push(o); count.set(v, (count.get(v) ?? 0) + 1);
  }
  if (!hit.length) return undefined;
  const used = shades.filter(s => count.has(s.i));
  for (const o of hit) {
    const rank = used.findIndex(s => s.i === img.px[o]);
    px[o] = used.length === 1 ? 5 : 1 + Math.round(rank / (used.length - 1) * 4);
  }
  return { width: img.width, height: img.height, px };
}

// ---- patch ---------------------------------------------------------------------------------------

export interface HouseHooks { alloc: number; lawn: number; children: number; pose: number }
export interface HouseTables { ground: number; swaps: number; lawns: number; roofs: number }

const code = (addr: number, f: (a: Asm) => void) => { const a = new Asm(addr); f(a); return a.assemble().bytes; };

export function houseSites(): (Omit<PatchSite, 'replacement'> & { replacement: (h: HouseHooks) => Uint8Array })[] {
  const pose = [0x7b5b8, 0x7b5c4].map(addr => ({ addr, original: code(addr, a => a.jsr(LIST_LOADER)), replacement: (h: HouseHooks) => code(addr, a => a.jsr(h.pose)) }));
  return [
    // house and trees ask for their palette
    { addr: 0x78a96, original: code(0x78a96, a => a.jmp(PALETTE_ALLOC)), replacement: h => code(0x78a96, a => a.jmp(h.alloc)) },
    // lawn strip: lea LAWN_RECORD.l,a5
    { addr: 0x78ab0, original: code(0x78ab0, a => a.lea(abs(LAWN_RECORD), 5)), replacement: h => code(0x78ab0, a => a.jsr(h.lawn)) },
    // the screen starts the lawn sprite: lea 0x78ab0(pc),a1 / jsr SPAWN_CHILD
    { addr: 0x783b0, original: code(0x783b0, a => a.w(0x43fa, 0x78ab0 - 0x783b2).jsr(SPAWN_CHILD)), replacement: h => code(0x783b0, a => a.jsr(h.children).nop().nop()) },
    ...pose,
  ];
}

export function checkHouseSites(p1: P1Image): void {
  for (const s of houseSites()) {
    const got = p1.slice(s.addr, s.original.length);
    if (s.original.some((v, i) => got[i] !== v)) throw new Error('patch site 0x' + s.addr.toString(16) + ' (clubhouse picture) does not hold the expected instructions; is this the original 200- ROM?');
  }
}

/**
 * Routines at 'base'. ground: the (slot, hole) table; swaps: per ground number a list {bank, new bank}, 0xFFFF;
 * lawns: per ground number a sprite record; roofs: [ground number][slot] sprite records, 0 = no snow.
 */
export function buildHouseCode(base: number, t: HouseTables): { bytes: Uint8Array; hooks: HouseHooks } {
  const saved = (1 << 2) | (1 << 3) | (1 << 8);
  // d1 = bank -> the hole's own version of it; everything else kept
  const swap = (a: Asm) => {
    a.label('swap'); a.push(saved);
    a.move('w', D(1), D(3)); pickGround(a, t.ground);
    a.lea(abs(t.swaps), 0); a.move('l', idx(0, 0, 1), A(0));
    a.label('next'); a.move('w', inc(0), D(1)); a.cmpi('w', 0xffff, D(1)); a.bcc('eq', 'none');
    a.move('w', inc(0), D(2)); a.cmp('w', D(3), 1); a.bcc('ne', 'next');
    a.move('w', D(2), D(1)); a.bcc('ra', 'done');
    a.label('none'); a.move('w', D(3), D(1));
    a.label('done'); a.pop(saved); a.rts();
  };
  // a5 = roof snow record of this hole and slot, d1 = the same (flags set)
  const roof = (a: Asm) => {
    a.label('roof'); pickGround(a, t.ground); a.lslw(2, 1);
    a.move('w', abs(COURSE_INDEX), D(2)); a.andi('w', 3, D(2)); a.lslw(2, 2); a.add('w', D(2), 1);
    a.lea(abs(t.roofs), 0); a.move('l', idx(0, 0, 1), A(5)); a.move('l', A(5), D(1)); a.rts();
  };
  const head = new Asm(base); swap(head); roof(head);
  const snowAt = base + head.assemble().bytes.length;   // the snow sprite's first state comes right after the two subroutines
  const a = new Asm(base);
  swap(a); roof(a);
  a.label('snow'); a.bcc('sr', 'roof'); a.jmp(SPRITE_FROM_RECORD);
  a.label('alloc'); a.bcc('sr', 'swap'); a.jmp(PALETTE_ALLOC);
  a.label('lawn'); pickGround(a, t.ground); a.lea(abs(t.lawns), 0); a.move('l', idx(0, 0, 1), A(5)); a.rts();
  a.label('children'); a.lea(abs(0x78ab0), 1); a.jsr(SPAWN_CHILD);
  a.bcc('sr', 'roof'); a.bcc('eq', 'bare'); a.lea(abs(snowAt), 1); a.jmp(SPAWN_CHILD);
  a.label('bare'); a.rts();
  // a0 = palette list: load its entries one by one through a swapped copy on the stack
  a.label('pose'); a.move('w', inc(0), D(4)); a.cmpi('w', 0xffff, D(4)); a.bcc('eq', 'bare');
  a.move('w', inc(0), D(1)); a.bcc('sr', 'swap');
  a.move('w', imm(0xffff), dec(7)); a.move('w', D(1), dec(7)); a.move('w', D(4), dec(7));
  a.push(1 << 8); a.lea(disp(4, 7), 0); a.jsr(LIST_LOADER); a.pop(1 << 8); a.lea(disp(6, 7), 7);
  a.bcc('ra', 'pose');
  const r = a.assemble();
  const at = (l: string) => r.labels.get(l)!;
  return { bytes: r.bytes, hooks: { alloc: at('alloc'), lawn: at('lawn'), children: at('children'), pose: at('pose') } };
}

export interface HouseContext {
  base: P1Image; image: P1Image; c1: Uint8Array; c2: Uint8Array;
  /** grounds in use (ground number = position + 1) and the address of the (slot, hole) table */
  kinds: readonly GroundKind[]; table: number;
  /** slots whose first hole is on snow */
  snowSlots: ReadonlySet<number>;
  tiles: TilePool;
  alloc: (size: number, align: number, label: string) => number | undefined;
  allocPalettes: (pals: Rgb5Color[][], label: string) => number[] | undefined;
}
export interface HouseReport { tiles: number; warnings: string[]; error?: string }

export function applyHouseGround(x: HouseContext): HouseReport {
  const rep: HouseReport = { tiles: 0, warnings: [] }, full = { ...rep, error: 'no program ROM space for the clubhouse picture colours' };
  const put = (bytes: Uint8Array, label: string): number | undefined => { const a = x.alloc(bytes.length, 2, label); if (a !== undefined) x.image.write(a, bytes); return a; };
  const longs = (v: number[]) => { const c = new CodeBuf(0); for (const n of v) c.l(n); return c.bytes(); };
  const record = (frame: number, px: number, py: number, key: number, bank: number) => { const c = new CodeBuf(0); c.l(frame).w(px, py, key, bank); return c.bytes(); };

  const swapLists: (number | undefined)[] = [put(new Uint8Array([0xff, 0xff]), 'clubhouse palettes 0')];
  const lawns: (number | undefined)[] = [LAWN_RECORD];
  for (const kind of x.kinds) {
    const g = houseGround(x.base, x.image, kind);
    const banks = x.allocPalettes([...g.swaps.map(s => s.palette), g.lawn], 'clubhouse palettes ' + kind);
    if (!banks) return full;
    const c = new CodeBuf(0); g.swaps.forEach((s, i) => c.w(s.bank, banks[i]!)); c.w(0xffff);
    swapLists.push(put(c.bytes(), 'clubhouse palette swaps ' + kind));
    const lawn = x.base.slice(LAWN_RECORD, 12).slice(), bank = banks[g.swaps.length]!;
    lawn[10] = bank >> 8; lawn[11] = bank & 0xff;
    lawns.push(put(lawn, 'clubhouse lawn ' + kind));
  }
  const roofs = new Array<number>(4 * (x.kinds.length + 1)).fill(0), snowy = x.kinds.filter(isSnowy);
  if (snowy.length && x.snowSlots.size) {
    const roofBanks = x.allocPalettes(snowy.map(roofPalette), 'clubhouse roof snow palettes');
    if (!roofBanks) return full;
    const built = new Map<number, number[]>();
    for (const s of x.snowSlots) {
      const frame = x.image.u32(HOUSE_FRAMES + 4 * s);
      const course = [0, 1, 2, 3].find(k => x.base.u32(HOUSE_FRAMES + 4 * k) === frame);
      if (course === undefined) continue;
      if (!built.has(course)) {
        const f: Frame = parseFrame(x.base, frame), before = x.tiles.written.length;
        const { img, ox, oy } = frameToIndexed(f, x.c1, x.c2);
        const cap = roofSnow(img, readBankPalette(x.base, x.base.u16(HOUSE_PALETTES + 2 * course)), course);
        if (!cap) continue;
        // on a full export the picture simply stays without the extra sprite
        const need = Math.ceil(cap.width / 16) * Math.ceil(cap.height / 16);
        if (x.tiles.remaining < need) { rep.warnings.push('no sprite tiles left for the snow on the clubhouse roof'); break; }
        try {
          const b = buildFrame(cap, ox, oy, x.tiles), at = put(b.bytes, 'clubhouse roof snow ' + course);
          const recs = at === undefined ? [] : roofBanks.map(bank => put(record(at, HOUSE_X, HOUSE_Y, ROOF_KEY, bank), 'clubhouse roof record ' + course));
          if (at === undefined || recs.some(r => r === undefined)) return full;
          built.set(course, recs as number[]); rep.tiles += x.tiles.written.length - before;
        } catch (e) { if (!(e instanceof TileBudgetError)) throw e; rep.warnings.push(e.message); break; }
      }
      built.get(course)!.forEach((rec, i) => { roofs[(x.kinds.indexOf(snowy[i]!) + 1) * 4 + s] = rec; });
    }
  }
  const at = [swapLists, lawns].map(l => l.some(v => v === undefined) ? undefined : put(longs(l as number[]), 'clubhouse tables'));
  const roofTable = put(longs(roofs), 'clubhouse roof table');
  const size = buildHouseCode(0, { ground: 0, swaps: 0, lawns: 0, roofs: 0 }).bytes.length, addr = x.alloc(size, 2, 'clubhouse routines');
  if (at.some(v => v === undefined) || roofTable === undefined || addr === undefined) return full;
  const c = buildHouseCode(addr, { ground: x.table, swaps: at[0]!, lawns: at[1]!, roofs: roofTable });
  x.image.write(addr, c.bytes);
  for (const s of houseSites()) x.image.write(s.addr, s.replacement(c.hooks));
  return rep;
}

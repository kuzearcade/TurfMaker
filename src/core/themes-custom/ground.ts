/**
 * Ground colours of a custom theme (docs/format/custom-themes.md): the grass of the round screen is
 * recoloured to snow, desert, dry grass or moonlit snow on the holes that use the theme. Only palettes change, the
 * ground keeps the game's own pictures; water, sand and cart paths keep their colours, except that
 * moonlit snow dims them a little towards blue (nightColour).
 *
 * These places draw the ground with palettes of their own:
 * - the behind-the-golfer view: slots of the shot-setup list. The theme's own palette list, loaded by
 *   the band routine right after it, simply replaces them;
 * - the overhead ball-flight view: the shot-launch list, loaded at two sites, and at a third for
 *   the close-up of the hole intro. The patch loads the
 *   original list and then the hole's own additions;
 * - the water animation of the flight view: a small actor keeps reloading the slots whose palettes
 *   hold both water and shore grass, from lists of its own. The patch points it at a recoloured copy;
 * - the hole strip (corner map and hole intro board): one palette asked for at two sites. The patch
 *   asks for the hole's own copy.
 * Colours are computed from the user's ROM at export time; only our target colours are stored here.
 */
import type { P1Image } from '../rom/p1';
import { readBankPalette, readPaletteRequestList, OVERHEAD_PALETTE_LIST_ADDR, PERSPECTIVE_PALETTE_LIST_ADDR, type Rgb5Color } from '../gfx/palette';
import { STRIP_PALETTE } from '../identity/tables';
import { Asm, D, A, abs, idx, imm } from '../patches/asm';
import { TUFT_SITE, tuftSiteOriginal } from './ground-tuft';
import { SHORE_SITE, SHORE_LISTS, SHORE_LISTS_SIZE, shoreCall } from './ground-shore';
import { COURSE_INDEX, HOLE_NUMBER } from '../patches/theme-hook';

export const GROUND_KINDS = ['snow', 'desert', 'dry', 'moonlit'] as const;
export type GroundKind = typeof GROUND_KINDS[number];
export const GROUND_NAMES: Readonly<Record<GroundKind, string>> = { snow: 'Snow', desert: 'Desert sand', dry: 'Dry grass', moonlit: 'Moonlit snow' };
export const isGroundKind = (v: unknown): v is GroundKind => (GROUND_KINDS as readonly unknown[]).includes(v);
/** Grounds under snow: snow on the clubhouse roof, snowy leaves in the full-screen pictures. */
export const isSnowy = (kind: GroundKind | undefined): boolean => kind === 'snow' || kind === 'moonlit';

/** Target colours from the darkest grass shade (0) to the lightest (1): position, r, g, b. */
type Ramp = readonly (readonly [number, number, number, number])[];
const RAMPS: Readonly<Record<GroundKind, Ramp>> = {
  snow: [[0, 70, 92, 135], [0.45, 150, 176, 208], [0.75, 212, 226, 240], [1, 250, 252, 255]],
  desert: [[0, 62, 32, 18], [0.45, 166, 104, 58], [0.75, 214, 158, 96], [1, 242, 204, 146]],
  dry: [[0, 50, 42, 10], [0.45, 126, 108, 38], [0.75, 172, 152, 66], [1, 208, 190, 106]],
  moonlit: [[0, 18, 26, 58], [0.45, 58, 86, 136], [0.75, 104, 140, 188], [1, 162, 196, 230]],
};

/** Grass shades of the game: green is the strongest channel (water is bluer, sand and paths redder; pure bright green marks the putting green). */
export function isGrass(c: Rgb5Color): boolean { return c.g > c.r && c.g > c.b && c.g < 28; }

export function groundColour(kind: GroundKind, c: Rgb5Color): Rgb5Color {
  return onRamp(RAMPS[kind], Math.max(0, Math.min(1, (c.g - 3) / 19)));
}

function onRamp(ramp: Ramp, t: number): Rgb5Color {
  let k = 1; while (k < ramp.length - 1 && t > ramp[k]![0]) k++;
  const a = ramp[k - 1]!, b = ramp[k]!, f = (t - a[0]) / (b[0] - a[0]);
  const m = (j: 1 | 2 | 3) => Math.round((a[j] + (b[j] - a[j]) * f) / 255 * 31);
  return { r: m(1), g: m(2), b: m(3) };
}

/** A colour by moonlight: darker and bluer. Whites and greys lose more red than sand and earth, which would turn green. */
export function nightColour(c: Rgb5Color): Rgb5Color {
  const warm = Math.max(0, Math.min(1, (c.r - c.b) / 8));
  return { r: Math.round(c.r * (0.54 + 0.08 * warm)), g: Math.round(c.g * (0.67 - 0.03 * warm)), b: Math.round(c.b * 0.82 + c.r * 0.04) };
}

/** Colours that are not grass: kept, but dimmed on moonlit snow. Greens stay for whoever recolours them (putting greens, map markers). */
export function otherColour(kind: GroundKind, c: Rgb5Color): Rgb5Color {
  return kind === 'moonlit' && !(c.g > c.r && c.g > c.b) ? nightColour(c) : { ...c };
}

/** Bare rock of cliffs and shores (warm grey to brown). */
const isRock = (c: Rgb5Color): boolean => c.r - c.b >= 2 && c.r >= c.g - 1;
const SNOWY_ROCK: Ramp = [[0, 20, 28, 48], [0.3, 60, 72, 98], [0.55, 112, 128, 156], [0.75, 176, 192, 216], [1, 248, 250, 255]];

/**
 * Colours that are not grass where the map draws rock. Under snow the rock is blue-grey and its lightest shades
 * are snow, which also gives custom out-of-bounds textures a white to use.
 */
export function rockColour(kind: GroundKind, c: Rgb5Color): Rgb5Color {
  if (!isSnowy(kind) || !isRock(c)) return otherColour(kind, c);
  const s = onRamp(SNOWY_ROCK, Math.min(1, c.g / 16));
  return kind === 'moonlit' ? nightColour(s) : s;
}

const same = (a: Rgb5Color, b: Rgb5Color): boolean => a.r === b.r && a.g === b.g && a.b === b.b;

/** The palette with its grass shades replaced (and the others dimmed on moonlit snow), or undefined when nothing changes. */
export function groundPalette(kind: GroundKind, pal: readonly Rgb5Color[], grass: (c: Rgb5Color) => boolean = isGrass,
  other: (c: Rgb5Color) => Rgb5Color = c => otherColour(kind, c)): Rgb5Color[] | undefined {
  let n = 0;
  const out = pal.map((c, i) => { if (!i) return { ...c }; const to = grass(c) ? groundColour(kind, c) : other(c); if (grass(c) || !same(c, to)) n++; return to; });
  return n ? out : undefined;
}

export interface GroundSlot { slot: number; palette: Rgb5Color[] }

/** From this slot on the overhead palettes draw cliffs, shores and the sea. */
const ROCK_SLOTS = 0x32;
const mapOther = (kind: GroundKind, slot: number) => (c: Rgb5Color): Rgb5Color => slot >= ROCK_SLOTS ? rockColour(kind, c) : otherColour(kind, c);

/**
 * Behind-the-golfer view: ground slots 0x10-0x27 (0x27 = the bunker with the grass on its lip). The water
 * slot 0x17 only changes when the night dims it. Not
 * 0x19 / 0x1A: those draw cliff walls and waterfalls, and holes with a cliff record (table 0x614E4) load
 * their own palettes there before the theme's list, which must not replace them.
 */
export function perspectiveGround(p1: P1Image, kind: GroundKind): GroundSlot[] {
  const out: GroundSlot[] = [];
  for (const { slot, bank } of readPaletteRequestList(p1, PERSPECTIVE_PALETTE_LIST_ADDR)) {
    if (slot < 0x10 || slot > 0x27 || (slot === 0x17 && kind !== 'moonlit') || slot === 0x19 || slot === 0x1a) continue;
    const palette = groundPalette(kind, readBankPalette(p1, bank));
    if (palette) out.push({ slot, palette });
  }
  return out;
}

/**
 * Overhead flight view. Slots 0x1A-0x1D draw putting greens only and stay; 0x18 and 0x19 draw green
 * edges, where the green's own shades have some red and the grass around it has none.
 */
export function overheadGround(p1: P1Image, kind: GroundKind): GroundSlot[] {
  const out: GroundSlot[] = [];
  for (const { slot, bank } of readPaletteRequestList(p1, OVERHEAD_PALETTE_LIST_ADDR)) {
    if (slot < 0x10 || slot > 0x3a || (slot >= 0x1a && slot <= 0x1d) || (slot >= 0x28 && slot <= 0x31)) continue;
    const edge = slot === 0x18 || slot === 0x19;
    const palette = groundPalette(kind, readBankPalette(p1, bank), edge ? c => isGrass(c) && c.r === 0 : isGrass, mapOther(kind, slot));
    if (palette) out.push({ slot, palette });
  }
  return out;
}

/** Lists of the flight view's palette animation (water shimmer): records {slot, bank, 0xFFFF}, phases ended by 0 or 0xFFFF. */
export const CYCLE_LISTS = 0x7a45c, CYCLE_LISTS_END = 0x7a560;

/** Records of the animation lists whose palettes hold grass: offset of the bank word in the block, and the recoloured palette. */
export function cycleGround(p1: P1Image, kind: GroundKind): { offset: number; palette: Rgb5Color[] }[] {
  const out: { offset: number; palette: Rgb5Color[] }[] = [];
  for (let a = CYCLE_LISTS; a + 6 <= CYCLE_LISTS_END;) {
    const slot = p1.u16(a);
    if (slot < 0x10 || slot > 0x3f || p1.u16(a + 4) !== 0xffff) { a += 2; continue; }
    const palette = groundPalette(kind, readBankPalette(p1, p1.u16(a + 2)), isGrass, mapOther(kind, slot));
    if (palette) out.push({ offset: a + 2 - CYCLE_LISTS, palette });
    a += 6;
  }
  return out;
}

export function stripGround(p1: P1Image, kind: GroundKind): Rgb5Color[] {
  const pal = readBankPalette(p1, STRIP_PALETTE);
  return groundPalette(kind, pal) ?? pal;
}

// ---- patch -------------------------------------------------------------------------------------

const LIST_LOADER = 0xb9bde;
export const PALETTE_ALLOC = 0xb9a22;
/** Shot launch: lea OVERHEAD_LIST(pc),a0 / jsr LIST_LOADER (10 bytes). */
export const OVERHEAD_SITES = [0x58498, 0x586d8] as const;
/** Strip palette: move #STRIP_PALETTE,d1 / jsr PALETTE_ALLOC (round HUD: move.w, 10 bytes; intro board: moveq, 8 bytes). */
export const STRIP_SITES = [{ addr: 0x5530e, quick: false }, { addr: 0x79892, quick: true }] as const;

/** Hole intro close-up: lea OVERHEAD_LIST.l,a0 / jsr LIST_LOADER (12 bytes). */
export const CLOSEUP_SITE = 0x79a9c;
/** Palette animation: jsr LIST_LOADER and jmp LIST_LOADER with a0 = list; only the target changes. */
export const CYCLE_SITES = [{ addr: 0x7a082, jump: false }, { addr: 0x7a0ec, jump: true }] as const;

export interface PatchSite { addr: number; original: Uint8Array; replacement: (hooks: GroundHooks) => Uint8Array }
export interface GroundHooks { overhead: number; strip: number; cycle: number; tuft: number; shore: number }

export function siteCode(addr: number, size: number, target: number): Uint8Array {
  const a = new Asm(addr); a.jsr(target);
  for (let n = 6; n < size; n += 2) a.nop();
  return a.assemble().bytes;
}

/** The places the patch changes, with the instructions the ROM must hold there (re-encoded with our assembler). */
export function groundSites(): PatchSite[] {
  const out: PatchSite[] = [];
  for (const addr of OVERHEAD_SITES) {
    const a = new Asm(addr); a.w(0x41fa, (OVERHEAD_PALETTE_LIST_ADDR - (addr + 2)) & 0xffff); a.jsr(LIST_LOADER);
    out.push({ addr, original: a.assemble().bytes, replacement: h => siteCode(addr, 10, h.overhead) });
  }
  {
    const a = new Asm(CLOSEUP_SITE); a.lea(abs(OVERHEAD_PALETTE_LIST_ADDR), 0); a.jsr(LIST_LOADER);
    out.push({ addr: CLOSEUP_SITE, original: a.assemble().bytes, replacement: h => siteCode(CLOSEUP_SITE, 12, h.overhead) });
  }
  for (const { addr, jump } of CYCLE_SITES) {
    const call = (to: number) => { const a = new Asm(addr); if (jump) a.jmp(to); else a.jsr(to); return a.assemble().bytes; };
    out.push({ addr, original: call(LIST_LOADER), replacement: h => call(h.cycle) });
  }
  out.push({ addr: TUFT_SITE, original: tuftSiteOriginal(), replacement: h => siteCode(TUFT_SITE, 10, h.tuft) });
  out.push({ addr: SHORE_SITE, original: shoreCall(0xb9cb6), replacement: h => shoreCall(h.shore) });
  for (const { addr, quick } of STRIP_SITES) {
    const a = new Asm(addr); if (quick) a.moveq(STRIP_PALETTE, 1); else a.move('w', imm(STRIP_PALETTE), D(1)); a.jsr(PALETTE_ALLOC);
    const original = a.assemble().bytes;
    out.push({ addr, original, replacement: h => siteCode(addr, original.length, h.strip) });
  }
  return out;
}

export function checkGroundSites(p1: P1Image): void {
  for (const s of groundSites()) {
    const got = p1.slice(s.addr, s.original.length);
    if (s.original.some((v, i) => got[i] !== v)) throw new Error('patch site 0x' + s.addr.toString(16) + ' (ground colours) does not hold the expected instructions; is this the original 200- ROM?');
  }
  for (let a = SHORE_LISTS; a < SHORE_LISTS + SHORE_LISTS_SIZE; a += 6) if (p1.u16(a) !== 0xff || p1.u16(a + 4) !== 0xffff) throw new Error('the far bank palette lists at 0x' + SHORE_LISTS.toString(16) + ' (ground colours) are not the original ones; is this the original 200- ROM?');
}

/** d1 = 4 * ground number of the current hole (table[(course & 3) * 32 + (hole & 31)]); uses d2 and a0. */
export function pickGround(a: Asm, table: number): void {
  a.move('w', abs(COURSE_INDEX), D(1)); a.andi('w', 3, D(1)); a.lslw(5, 1);
  a.move('w', abs(HOLE_NUMBER), D(2)); a.andi('w', 0x1f, D(2)); a.add('w', D(2), 1);
  a.lea(abs(table), 0); a.moveq(0, 2); a.move('b', idx(0, 0, 1), D(2));
  a.lslw(2, 2); a.move('w', D(2), D(1));
}

/**
 * The two routines at 'base'. table: 128 ground numbers (0 = unchanged); lists: one palette list
 * address per ground number; banks: one long per ground number, the strip's palette bank; cycles: one
 * long per ground number, the distance from the animation lists to their recoloured copy.
 */
export function buildGroundCode(base: number, table: number, lists: number, banks: number, cycles: number): { bytes: Uint8Array; hooks: Omit<GroundHooks, 'tuft' | 'shore'> } {
  const a = new Asm(base);
  a.label('overhead');                              // d1, d2, a0-a2 are the loader's own scratch registers
  a.lea(abs(OVERHEAD_PALETTE_LIST_ADDR), 0); a.jsr(LIST_LOADER);
  pickGround(a, table);
  a.lea(abs(lists), 0); a.move('l', idx(0, 0, 1), A(0));
  a.jmp(LIST_LOADER);
  a.label('cycle');                                 // a0 = one of the animation lists
  a.push(1 << 8); pickGround(a, table);
  a.lea(abs(cycles), 0); a.move('l', idx(0, 0, 1), D(1));
  a.pop(1 << 8);
  a.add('l', A(0), 1); a.move('l', D(1), A(0));
  a.jmp(LIST_LOADER);
  a.label('strip');                                 // only d1 may change
  const keep = (1 << 2) | (1 << 8);                 // d2, a0
  a.push(keep); pickGround(a, table);
  a.lea(abs(banks), 0); a.move('l', idx(0, 0, 1), D(1));
  a.pop(keep);
  a.jmp(PALETTE_ALLOC);
  const r = a.assemble();
  return { bytes: r.bytes, hooks: { cycle: r.labels.get('cycle')!, overhead: r.labels.get('overhead')!, strip: r.labels.get('strip')! } };
}

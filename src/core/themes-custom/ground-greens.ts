/**
 * Putting greens of a recoloured ground (docs/format/custom-themes.md): palettes only, computed from
 * the user's ROM. Places that draw a green, each with palettes of its own:
 * - overhead view, hole intro close-up and putting screen: slots 0x18-0x1D of the shot-launch list, and
 *   a darker set loaded by 0x5922E for greens that lie in the rough;
 * - behind the golfer, near: slots 0x1B / 0x1D of the ground; far: a sprite whose palette is one of
 *   three banks asked for through the scenery sprites' shared palette request at 0x678A2 (raised
 *   ground around greens asks at 0x67DAE); the shared routine of ground-trees.ts swaps the banks;
 * - putting screen: the picture with the putter and the hole uses slot 0x30. That screen draws the sky
 *   band after its own palettes, and the band list of a recoloured theme holds the ground of the
 *   behind-the-golfer view, so the overhead palettes are put back after it. The strip of green in front of the
 *   cup, which hides the ball as it drops in, is a sprite that asks for one of the far green's banks at 0x6EDA0;
 * The hole strip keeps its bright green marker: recoloured, the few pixels of a green get lost in it.
 */
import type { P1Image } from '../rom/p1';
import { readBankPalette, readPaletteRequestList, OVERHEAD_PALETTE_LIST_ADDR, type Rgb5Color } from '../gfx/palette';
import { Asm, A, abs, idx } from '../patches/asm';
import { ROCK_BANK, teePalette } from './ground-tee';
import { groundPalette, isGrass, pickGround, type GroundKind, type GroundSlot } from './ground';

/** Target colours from a dark to a light green shade: position, r, g, b. */
const RAMPS: Readonly<Record<GroundKind, readonly (readonly [number, number, number, number])[]>> = {
  snow: [[0, 78, 124, 138], [0.5, 134, 184, 192], [1, 188, 230, 226]],
  desert: [[0, 132, 88, 66], [0.5, 206, 162, 132], [1, 244, 216, 184]],
  dry: [[0, 66, 92, 34], [0.5, 118, 148, 62], [1, 172, 194, 100]],
  moonlit: [[0, 30, 78, 104], [0.5, 66, 132, 158], [1, 122, 188, 202]],
};

export function greenColour(kind: GroundKind, c: Rgb5Color): Rgb5Color {
  const ramp = RAMPS[kind], t = Math.max(0, Math.min(1, (c.g - 6) / 16));
  const k = t > ramp[1]![0] ? 2 : 1, a = ramp[k - 1]!, b = ramp[k]!, f = (t - a[0]) / (b[0] - a[0]);
  const m = (j: 1 | 2 | 3) => Math.round((a[j] + (b[j] - a[j]) * f) / 255 * 31);
  return { r: m(1), g: m(2), b: m(3) };
}

function greenPalette(kind: GroundKind, pal: readonly Rgb5Color[]): Rgb5Color[] {
  return pal.map((c, i) => (i && isGrass(c) ? greenColour(kind, c) : { ...c }));
}

const VIEW_SLOTS = [0x1b, 0x1d], EDGE_SLOTS = [0x18, 0x19], GREEN_SLOTS = [0x1a, 0x1b, 0x1c, 0x1d];
/** Palettes loaded instead of slots 0x1A-0x1D when the green lies in the rough. */
const ROUGH_GREEN_LIST = 0x5925a;
/** The picture beside the green on the putting screen. */
const PANEL_SLOT = 0x30;
/** Banks of the far green sprite: near a scene target, normal, in the rough. */
const GREEN_SPRITE_BANKS = [0x0a, 0x04, 0x02], MOUND_BANK = 0x6d;
/** Far bunkers behind the golfer (sand with a grass lip), (the free-standing rock of the flight view shares the tee rock's bank). */
const BUNKER_SPRITE_BANK = 0x16;

/** Additions to the behind-the-golfer ground (perspectiveGround), to be loaded after it. */
export function perspectiveGreens(p1: P1Image, kind: GroundKind, listAddr: number): GroundSlot[] {
  return readPaletteRequestList(p1, listAddr).filter(x => VIEW_SLOTS.includes(x.slot)).map(x => ({ slot: x.slot, palette: greenPalette(kind, readBankPalette(p1, x.bank)) }));
}

/** Additions to the overhead ground (overheadGround), to be loaded after it. In the edge slots the green's shades have some red, the grass around it none. */
export function overheadGreens(p1: P1Image, kind: GroundKind): GroundSlot[] {
  const out: GroundSlot[] = [];
  for (const { slot, bank } of readPaletteRequestList(p1, OVERHEAD_PALETTE_LIST_ADDR)) {
    const pal = readBankPalette(p1, bank);
    if (GREEN_SLOTS.includes(slot)) out.push({ slot, palette: greenPalette(kind, pal) });
    else if (EDGE_SLOTS.includes(slot)) {
      const grass = groundPalette(kind, pal, c => isGrass(c) && c.r === 0) ?? pal;
      out.push({ slot, palette: pal.map((c, i) => (i && isGrass(c) && c.r > 0 ? greenColour(kind, c) : grass[i]!)) });
    }
  }
  return out;
}

export function roughGreens(p1: P1Image, kind: GroundKind): GroundSlot[] {
  return readPaletteRequestList(p1, ROUGH_GREEN_LIST).map(x => ({ slot: x.slot, palette: greenPalette(kind, readBankPalette(p1, x.bank)) }));
}

/** The putting screen's picture palette. */
export function puttPanel(p1: P1Image, kind: GroundKind): GroundSlot[] {
  return readPaletteRequestList(p1, OVERHEAD_PALETTE_LIST_ADDR).filter(x => x.slot === PANEL_SLOT).map(x => ({ slot: x.slot, palette: greenPalette(kind, readBankPalette(p1, x.bank)) }));
}

/** Scenery sprite palettes to replace: original bank and recoloured palette. */
export function greenSprites(p1: P1Image, kind: GroundKind): { bank: number; palette: Rgb5Color[] }[] {
  const mound = readBankPalette(p1, MOUND_BANK), bunker = readBankPalette(p1, BUNKER_SPRITE_BANK);
  return [...GREEN_SPRITE_BANKS.map(bank => ({ bank, palette: greenPalette(kind, readBankPalette(p1, bank)) })),
    { bank: MOUND_BANK, palette: groundPalette(kind, mound) ?? mound },
    { bank: BUNKER_SPRITE_BANK, palette: groundPalette(kind, bunker) ?? bunker }, { bank: ROCK_BANK, palette: teePalette(kind, readBankPalette(p1, ROCK_BANK), true) }];
}

/**
 * Palette list that puts the overhead view back on the putting screen: every ground slot the band
 * list may have changed, with the ground's bank or else the original one, then the picture.
 */
export function puttRestoreList(p1: P1Image, overhead: readonly (readonly [slot: number, bank: number])[], panel: readonly (readonly [slot: number, bank: number])[]): [number, number][] {
  const own = new Map(overhead);
  const out = readPaletteRequestList(p1, OVERHEAD_PALETTE_LIST_ADDR).filter(x => x.slot >= 0x10 && x.slot <= 0x27).map(x => [x.slot, own.get(x.slot) ?? x.bank] as [number, number]);
  return [...out, ...panel.map(([s, b]) => [s, b] as [number, number])];
}

// ---- patch -------------------------------------------------------------------------------------

const LIST_LOADER = 0xb9bde, BAND_ROUTINE = 0x63f38, ROUGH_GREEN_CHECK = 0x5922e;

/** jsr palette allocator of the raised ground around greens; handled by the shared scenery routine. */
export const MOUND_SITE = 0x67dae;
/** The same call for the green in front of the cup when the ball drops in (putting screen). */
export const CUP_SITE = 0x6eda0;
/** The same call for the rock in the flight view. */
export const ROCK_SITE = 0x2fb4;

export interface GreensHooks { rough: number; putt: number }
interface Site { addr: number; original: Uint8Array; replacement: (h: GreensHooks) => Uint8Array }

export function greensSites(): Site[] {
  const call = (addr: number, to: number, nops = 0) => { const a = new Asm(addr); a.jsr(to); for (let i = 0; i < nops; i++) a.nop(); return a.assemble().bytes; };
  const rough = new Asm(0x5924e); rough.w(0x41fa, (ROUGH_GREEN_LIST - 0x59250) & 0xffff); rough.jsr(LIST_LOADER);
  return [
    { addr: 0x5924e, original: rough.assemble().bytes, replacement: h => call(0x5924e, h.rough, 2) },
    { addr: 0x6ee54, original: call(0x6ee54, BAND_ROUTINE), replacement: h => call(0x6ee54, h.putt) },
  ];
}

export function checkGreensSites(p1: P1Image): void {
  const sprites = [MOUND_SITE, CUP_SITE, ROCK_SITE].map(addr => { const a = new Asm(addr); a.jsr(0xb9a22); return { addr, original: a.assemble().bytes }; });
  for (const s of [...greensSites(), ...sprites]) {
    const got = p1.slice(s.addr, s.original.length);
    if (s.original.some((v, i) => got[i] !== v)) throw new Error('patch site 0x' + s.addr.toString(16) + ' (putting green colours) does not hold the expected instructions; is this the original 200- ROM?');
  }
}

/**
 * table: the (slot, hole) ground numbers; the others: one long per ground number, the address of its
 * palette list (rough greens; putting screen).
 */
export function buildGreensCode(base: number, table: number, rough: number, putt: number): { bytes: Uint8Array; hooks: GreensHooks } {
  const a = new Asm(base);
  const list = (tab: number) => { pickGround(a, table); a.lea(abs(tab), 0); a.move('l', idx(0, 0, 1), A(0)); };
  a.label('rough');
  a.lea(abs(ROUGH_GREEN_LIST), 0); a.jsr(LIST_LOADER);
  list(rough); a.jmp(LIST_LOADER);
  a.label('putt');                                  // the band routine ends in the list loader, so its scratch registers are free here too
  a.jsr(BAND_ROUTINE);
  list(putt); a.jsr(LIST_LOADER);
  a.jmp(ROUGH_GREEN_CHECK);
  const r = a.assemble();
  return { bytes: r.bytes, hooks: { rough: r.labels.get('rough')!, putt: r.labels.get('putt')! } };
}

export type BankPairs = [number, number][];
export interface GreensData { rough: BankPairs; putt: BankPairs }

/** Write lists, address tables, routines and sites. grounds[k] belongs to ground number k + 1. False when there is no space. */
export function writeGreensPatch(image: P1Image, alloc: (size: number, align: number, label: string) => number | undefined, table: number, grounds: readonly GreensData[]): boolean {
  const words = (l: BankPairs) => { const b = new Uint8Array(l.length * 4 + 2).fill(0xff); l.flat().forEach((v, i) => { b[2 * i] = v >> 8; b[2 * i + 1] = v & 0xff; }); return b; };
  const none: GreensData = { rough: [], putt: [] };
  const tabs: number[] = [];
  for (const key of ['rough', 'putt'] as const) {
    const addrs = [none, ...grounds].map((g, i) => { const b = words(g[key]), at = alloc(b.length, 2, 'green ' + key + ' list ' + i); if (at !== undefined) image.write(at, b); return at; });
    const tab = alloc(4 * addrs.length, 2, 'green ' + key + ' addresses');
    if (tab === undefined || addrs.some(x => x === undefined)) return false;
    addrs.forEach((x, i) => image.w32(tab + 4 * i, x!));
    tabs.push(tab);
  }
  const at = alloc(buildGreensCode(0, 0, 0, 0).bytes.length, 2, 'green routines');
  if (at === undefined) return false;
  const code = buildGreensCode(at, table, tabs[0]!, tabs[1]!);
  image.write(at, code.bytes);
  for (const s of greensSites()) image.write(s.addr, s.replacement(code.hooks));
  return true;
}

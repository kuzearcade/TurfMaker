/**
 * Tee colours of a ground (snow, desert, dry grass; docs/format/custom-themes.md). Two things draw it:
 * - the pad under the golfer: palette slot 0x18, filled when the pad is drawn. Tees whose record has flag
 *   bit 4 keep the slot as the shot-setup list left it, the others load a one-entry list. The patch
 *   replaces the whole choice with a routine that knows the hole's ground;
 * - the small tee in the overhead view (and the rock under it on water crossings): object sprites that
 *   ask for a palette by bank. The patch asks for the hole's own copy.
 * Both keep the light and dark pattern of the game's palettes (read from the user's ROM at export) in the
 * colours of the ground, with a tint that sets the tee apart from the fairway.
 */
import type { P1Image } from '../rom/p1';
import type { Rgb5Color } from '../gfx/palette';
import { readBankPalette, readPaletteRequestList, PERSPECTIVE_PALETTE_LIST_ADDR } from '../gfx/palette';
import { Asm, A, D, abs, disp, idx, imm } from '../patches/asm';
import { groundPalette, isGrass, otherColour, pickGround, rockColour, type GroundKind } from './ground';

const LIST_LOADER = 0xb9bde, PALETTE_ALLOC = 0xb9a22;
/** The pad's palette slot and its list: one {slot, bank} pair and the end mark. */
export const TEE_SLOT = 0x18, TEE_LIST = 0x618d6;
/** btst #4,1(a0) / bne end / lea TEE_LIST(pc),a0 / jsr LIST_LOADER / end: rts, with a0 = the tee's record. */
export const TEE_PAD_SITE = 0x618c0;
/** move #bank,d1 stands right before each of these jsr PALETTE_ALLOC; it stays, the editor reads the bank there. */
export const TEE_SPRITE_SITES = [{ addr: 0x3016, bank: 0x6f, quick: true }, { addr: 0x3046, bank: 0x249, quick: false }] as const;
/** Bank of the rock under a tee. */
export const ROCK_BANK = 0x249;

/** Factors on red, green and blue after the ground's own colours. */
const TINT: Readonly<Record<GroundKind, readonly [number, number, number]>> = {
  snow: [0.78, 0.89, 1],
  desert: [0.82, 0.74, 0.72],
  dry: [0.82, 0.94, 0.78],
  moonlit: [0.74, 0.84, 0.94],
};

/** The palette with its grass in the tee's colours; other colours stay (rock = the rock under a tee: snowy on snow, like the cliffs of the map). */
export function teePalette(kind: GroundKind, pal: readonly Rgb5Color[], rock = false): Rgb5Color[] {
  const [r, g, b] = TINT[kind];
  // the tint is for the grass only
  return groundPalette(kind, pal, isGrass, c => rock ? rockColour(kind, c) : otherColour(kind, c))?.map((c, i) => !i || !isGrass(pal[i]!) ? c
    : { r: Math.round(c.r * r), g: Math.round(c.g * g), b: Math.round(c.b * b) }) ?? pal.map(c => ({ ...c }));
}

/** The instructions the ROM must hold at the sites (re-encoded with our assembler). */
export function teeSites(): { addr: number; original: Uint8Array }[] {
  const pad = new Asm(TEE_PAD_SITE);
  pad.btsti(4, disp(1, 0)); pad.w(0x6600, 0x0c); pad.w(0x41fa, TEE_LIST - (TEE_PAD_SITE + 12)); pad.jsr(LIST_LOADER); pad.rts();
  return [{ addr: TEE_PAD_SITE, original: pad.assemble().bytes }, ...TEE_SPRITE_SITES.map(({ addr, bank, quick }) => {
    const a = new Asm(addr - (quick ? 2 : 4));
    if (quick) a.moveq(bank, 1); else a.move('w', imm(bank), D(1));
    a.jsr(PALETTE_ALLOC);
    return { addr: a.base, original: a.assemble().bytes };
  })];
}

/**
 * The routines. table: 128 ground numbers (0 = unchanged). plain / flagged: one palette list address per
 * ground number for tees without / with flag bit 4. sprites: for each sprite site one long per ground
 * number, its palette bank.
 */
export function buildTeeCode(base: number, table: number, plain: number, flagged: number, sprites: readonly number[]): { bytes: Uint8Array; pad: number; sprites: number[] } {
  const a = new Asm(base);
  a.label('pad');                                   // d1, d2, a0-a2 are the loader's own scratch registers
  a.btsti(4, disp(1, 0)); a.bcc('ne', 'flagged');
  for (const [name, lists] of [['plain', plain], ['flagged', flagged]] as const) {
    a.label(name); pickGround(a, table);
    a.lea(abs(lists), 0); a.move('l', idx(0, 0, 1), A(0));
    a.jmp(LIST_LOADER);
  }
  const keep = (1 << 2) | (1 << 8);                 // d2, a0: only d1 may change
  sprites.forEach((banks, i) => {
    a.label('sprite' + i);
    a.push(keep); pickGround(a, table);
    a.lea(abs(banks), 0); a.move('l', idx(0, 0, 1), D(1));
    a.pop(keep);
    a.jmp(PALETTE_ALLOC);
  });
  const r = a.assemble();
  return { bytes: r.bytes, pad: r.labels.get('pad')!, sprites: sprites.map((_, i) => r.labels.get('sprite' + i)!) };
}

export interface GroundPatchContext {
  base: P1Image;
  image: P1Image;
  /** grounds of this export; ground number = index + 1 */
  kinds: readonly GroundKind[];
  /** address of the 128-byte (slot, hole) table of ground numbers */
  table: number;
  alloc(size: number, align: number, label: string): number | undefined;
  allocPalettes(pals: Rgb5Color[][], label: string): number[] | undefined;
}

/** Writes palettes, lists, routines and sites; returns a problem in words, or undefined. */
export function writeTeeGround({ base, image, kinds, table, alloc, allocPalettes }: GroundPatchContext): string | undefined {
  for (const s of teeSites()) {
    const got = base.slice(s.addr, s.original.length);
    if (s.original.some((v, i) => got[i] !== v)) return 'patch site 0x' + s.addr.toString(16) + ' (tee colours) does not hold the expected instructions; is this the original 200- ROM?';
  }
  const plainBank = readPaletteRequestList(base, TEE_LIST)[0]?.bank;
  const flaggedBank = readPaletteRequestList(base, PERSPECTIVE_PALETTE_LIST_ADDR).find(x => x.slot === TEE_SLOT)?.bank;
  if (plainBank === undefined || flaggedBank === undefined) return 'the tee pad has no palette';
  const sources = [plainBank, flaggedBank, ...TEE_SPRITE_SITES.map(s => s.bank)];
  const banks = allocPalettes(kinds.flatMap(k => sources.map(b => teePalette(k, readBankPalette(base, b), b === ROCK_BANK))), 'tee palettes');
  const n = kinds.length, longs = sources.length * (n + 1);
  const tables = alloc(4 * longs, 2, 'tee tables'), pairs = alloc(12 * n, 2, 'tee palette lists');
  const spriteTables = TEE_SPRITE_SITES.map((_, i) => (tables ?? 0) + 4 * (n + 1) * (2 + i));
  const build = (at: number) => buildTeeCode(at, table, tables ?? 0, (tables ?? 0) + 4 * (n + 1), spriteTables);
  const at = alloc(build(0).bytes.length, 2, 'tee routines');
  if (!banks || tables === undefined || pairs === undefined || at === undefined) return 'no program ROM space for the tee colours';
  sources.forEach((source, s) => {
    const row = tables + 4 * (n + 1) * s;
    // ground 0: the game's own list, the end mark of that list (load nothing), or the original bank
    image.w32(row, s === 0 ? TEE_LIST : s === 1 ? TEE_LIST + 4 : source);
    for (let k = 0; k < n; k++) {
      const bank = banks[k * sources.length + s]!;
      if (s > 1) { image.w32(row + 4 * (k + 1), bank); continue; }
      const p = pairs + 6 * (2 * k + s);
      image.w16(p, TEE_SLOT); image.w16(p + 2, bank); image.w16(p + 4, 0xffff);
      image.w32(row + 4 * (k + 1), p);
    }
  });
  const code = build(at);
  image.write(at, code.bytes);
  image.write(TEE_PAD_SITE, new Asm(TEE_PAD_SITE).jmp(code.pad).assemble().bytes);
  TEE_SPRITE_SITES.forEach((s, i) => image.write(s.addr, new Asm(s.addr).jsr(code.sprites[i]!).assemble().bytes));
  return undefined;
}

/**
 * Ground colours of the ball's lie pictures (docs/format/custom-themes.md):
 * - the framed close-up after a shot (fairway, rough, heavy rough; bunkers when the night dims them). Each lie has a short script that sets
 *   a palette and a frame; the patch runs a copy of the grass scripts that asks for a recoloured palette.
 *   The putting green's longer script is entered through a short one that sets the palette and then jumps
 *   into the original. Water has a script and a palette of its own and stays;
 * - the small round picture in the power gauge, drawn on the fix layer: one palette serves all grass
 *   lies, the tee and the putting green. The putting green gets the greens' colours, the others the ground's.
 * The ball has colours of its own in both palettes; they are kept.
 */
import type { P1Image } from '../rom/p1';
import { PALETTE_BANK_ADDR, readBankPalette, type Rgb5Color } from '../gfx/palette';
import { Asm, D, A, abs, idx } from '../patches/asm';
import { groundColour, nightColour, pickGround, type GroundKind } from './ground';
import { greenColour } from './ground-greens';

/** Scripts of the grass lies (three) and the bunker lies (four): {op 1, palette bank, op 0, frame address}, 10 bytes each. */
export const LIE_SCRIPTS = 0x6bde0, LIE_SCRIPT_SIZE = 10, GRASS_SCRIPT_COUNT = 3, LIE_SCRIPT_COUNT = 7;
const LIE_SCRIPTS_SIZE = LIE_SCRIPT_SIZE * LIE_SCRIPT_COUNT, LIE_SCRIPTS_END = LIE_SCRIPTS + LIE_SCRIPTS_SIZE;
/** Script of the putting green: {op 1, palette bank}, then the animation. */
export const GREEN_SCRIPT = 0x6be76;
/** Script op 4: jump to a 24-bit address. */
const OP_JUMP = 0x04000000;
const SCRIPT_START = 0x68600, FIX_PALETTE_SET = 0xb9d86;
/** The fix layer's palettes are the same bank, counted from here. */
const FIX_PALETTE_BASE = 0xb7ef0;
export const FIX_BANK_OFFSET = (FIX_PALETTE_BASE - PALETTE_BANK_ADDR) / 64;
/** Fix palette of the grass lie icons. */
export const ICON_PALETTE = 3;
/** Surface under the ball; 3 = putting green. */
export const BALL_LIE = 0x106fd6;
export const LIE_GREEN = 3;

/** jsr SCRIPT_START in the lie picture actor; jsr FIX_PALETTE_SET in the lie icon routine. */
export const CLOSEUP_SITES = { script: { addr: 0x6d2e0, target: SCRIPT_START }, icon: { addr: 0x56a8e, target: FIX_PALETTE_SET } } as const;

/** Grass in these palettes is clearly green; the ball's shading is grey with at most a slight tint. */
export function isLieGrass(c: Rgb5Color): boolean { return c.g - Math.max(c.r, c.b) >= 4; }

/** Snow stops short of white here, or the ball would vanish in it. */
const LIGHTEST: Readonly<Record<GroundKind, number>> = { snow: 0.72, desert: 0.95, dry: 0.95, moonlit: 0.8 };

/** Grass shades spread evenly over the ground's colours, darkest to lightest; the green glow on a white ball goes. */
export function liePalette(kind: GroundKind, pal: readonly Rgb5Color[]): Rgb5Color[] {
  const g = pal.filter((c, i) => i > 0 && isLieGrass(c)).map(c => c.g);
  const lo = Math.min(...g), span = Math.max(1, Math.max(...g) - lo);
  return pal.map((c, i) => i > 0 && isLieGrass(c) ? groundColour(kind, { r: 0, g: 3 + 19 * LIGHTEST[kind] * (c.g - lo) / span, b: 0 })
    : i > 0 && c.g >= 26 && c.g > c.r && c.g > c.b ? { r: c.g, g: c.g, b: c.g } : { ...c });
}

/** Bunker lies: the sand darker by night, the ball (all its shades are near grey) as it is. */
export function lieSandPalette(kind: GroundKind, pal: readonly Rgb5Color[]): Rgb5Color[] {
  return pal.map((c, i) => i > 0 && kind === 'moonlit' && c.r - c.b >= 3 ? nightColour(c) : { ...c });
}

/** The same for the putting green, with the greens' colours. */
export function lieGreenPalette(kind: GroundKind, pal: readonly Rgb5Color[]): Rgb5Color[] {
  const g = pal.filter((c, i) => i > 0 && isLieGrass(c)).map(c => c.g);
  const lo = Math.min(...g), span = Math.max(1, Math.max(...g) - lo);
  return liePalette(kind, pal).map((c, i) => i > 0 && isLieGrass(pal[i]!) ? greenColour(kind, { r: 0, g: 6 + 13 * (pal[i]!.g - lo) / span, b: 0 }) : c);
}

const call = (addr: number, target: number): Uint8Array => { const a = new Asm(addr); a.jsr(target); return a.assemble().bytes; };

/** Undefined when the ROM holds what the patch expects. */
export function checkCloseup(p1: P1Image): string | undefined {
  for (const { addr, target } of Object.values(CLOSEUP_SITES)) {
    const want = call(addr, target), got = p1.slice(addr, want.length);
    if (want.some((v, i) => got[i] !== v)) return 'patch site 0x' + addr.toString(16) + ' (lie picture colours) does not hold the expected instructions; is this the original 200- ROM?';
  }
  for (let k = 0; k < LIE_SCRIPT_COUNT; k++) {
    const a = LIE_SCRIPTS + k * LIE_SCRIPT_SIZE;
    if (p1.u16(a) !== 0x0100 || p1.u16(a + 4) !== 0) return 'the lie picture scripts at 0x' + LIE_SCRIPTS.toString(16) + ' are not the original ones';
  }
  if (p1.u16(GREEN_SCRIPT) !== 0x0100) return 'the lie picture script at 0x' + GREEN_SCRIPT.toString(16) + ' is not the original one';
  return undefined;
}

/**
 * table: the 128 ground numbers; deltas: one long per ground number, the distance from the scripts to
 * their copy; greens: one long per ground number, the putting green's script; icons: one long per ground
 * number (grounds + 1 of them), the icon palette counted from the fix palettes, then the same for the putting green.
 */
export function buildCloseupCode(base: number, table: number, deltas: number, greens: number, icons: number, grounds: number): { bytes: Uint8Array; script: number; icon: number } {
  const a = new Asm(base);
  a.label('script');                                // a0 = script of the lie; d1 is free at the site
  const keep = (1 << 2) | (1 << 8);                 // d2, a0
  a.move('l', A(0), D(1)); a.cmpi('l', GREEN_SCRIPT, D(1)); a.bcc('ne', 'grass');
  a.push(1 << 2); pickGround(a, table);
  a.lea(abs(greens), 0); a.move('l', idx(0, 0, 1), A(0));
  a.pop(1 << 2); a.jmp(SCRIPT_START);
  a.label('grass');
  a.cmpi('l', LIE_SCRIPTS_END, D(1)); a.bcc('cc', 'run');
  a.push(keep); pickGround(a, table);
  a.lea(abs(deltas), 0); a.move('l', idx(0, 0, 1), D(1));
  a.pop(keep);
  a.add('l', A(0), 1); a.move('l', D(1), A(0));
  a.label('run'); a.jmp(SCRIPT_START);
  a.label('icon');                                  // d1 = slot, d2 = palette, d3, d4 = the setter's inputs
  a.cmpi('w', ICON_PALETTE, D(2)); a.bcc('ne', 'set');
  const keepIcon = (1 << 1) | (1 << 8);             // d1, a0
  a.push(keepIcon); pickGround(a, table);
  a.cmpi('w', LIE_GREEN, abs(BALL_LIE)); a.bcc('ne', 'lie'); a.addi('w', 4 * (grounds + 1), D(1)); a.label('lie');
  a.lea(abs(icons), 0); a.move('l', idx(0, 0, 1), D(2));
  a.pop(keepIcon);
  a.label('set'); a.jmp(FIX_PALETTE_SET);
  const r = a.assemble();
  return { bytes: r.bytes, script: r.labels.get('script')!, icon: r.labels.get('icon')! };
}

export interface CloseupContext {
  base: P1Image; image: P1Image;
  /** grounds in table order: number 1 is kinds[0] */
  kinds: readonly GroundKind[];
  /** address of the 128-byte (slot, hole) ground table */
  table: number;
  alloc: (size: number, align: number, label: string) => number | undefined;
  /** writes palettes and returns their bank numbers */
  allocPalettes: (pals: Rgb5Color[][], label: string) => number[] | undefined;
}

/** Writes palettes, script copies, tables, routines and sites; returns an error message or undefined. */
export function writeCloseupPatch(o: CloseupContext): string | undefined {
  const bad = checkCloseup(o.base);
  if (bad) return bad;
  const space = 'no program ROM space for the lie picture colours';
  const deltas = new Asm(0), greens = new Asm(0), icons = new Asm(0), greenIcons: number[] = [ICON_PALETTE];
  deltas.l(0); greens.l(GREEN_SCRIPT); icons.l(ICON_PALETTE);
  const greenBank = o.base.u16(GREEN_SCRIPT + 2), iconBank = FIX_BANK_OFFSET + ICON_PALETTE;
  const scriptBanks = Array.from({ length: LIE_SCRIPT_COUNT }, (_, k) => o.base.u16(LIE_SCRIPTS + k * LIE_SCRIPT_SIZE + 2));
  const grassBanks = [...new Set(scriptBanks.slice(0, GRASS_SCRIPT_COUNT))], sandBanks = [...new Set(scriptBanks.slice(GRASS_SCRIPT_COUNT))], n = grassBanks.length;
  for (const kind of o.kinds) {
    const pals = [...[...grassBanks, iconBank].map(b => liePalette(kind, readBankPalette(o.base, b))), ...[greenBank, iconBank].map(b => lieGreenPalette(kind, readBankPalette(o.base, b))),
      ...sandBanks.map(b => lieSandPalette(kind, readBankPalette(o.base, b)))];
    const banks = o.allocPalettes(pals, 'ground lie palettes ' + kind), at = o.alloc(LIE_SCRIPTS_SIZE, 2, 'ground lie scripts ' + kind), green = o.alloc(8, 2, 'ground lie green script ' + kind);
    if (!banks || at === undefined || green === undefined) return space;
    o.image.w16(green, 0x0100); o.image.w16(green + 2, banks[n + 1]!); o.image.w32(green + 4, OP_JUMP + GREEN_SCRIPT + 4);
    greens.l(green); greenIcons.push(banks[n + 2]! - FIX_BANK_OFFSET);
    o.image.write(at, o.base.slice(LIE_SCRIPTS, LIE_SCRIPTS_SIZE));
    scriptBanks.forEach((b, k) => o.image.w16(at + k * LIE_SCRIPT_SIZE + 2, k < GRASS_SCRIPT_COUNT ? banks[grassBanks.indexOf(b)]! : banks[n + 3 + sandBanks.indexOf(b)]!));
    deltas.l((at - LIE_SCRIPTS) >>> 0); icons.l(banks[n]! - FIX_BANK_OFFSET);
  }
  greenIcons.forEach(x => icons.l(x));
  const db = deltas.assemble().bytes, gb = greens.assemble().bytes, ib = icons.assemble().bytes;
  const dAddr = o.alloc(db.length, 2, 'ground lie script offsets'), gAddr = o.alloc(gb.length, 2, 'ground lie green scripts'), iAddr = o.alloc(ib.length, 2, 'ground lie icon palettes');
  const cAddr = o.alloc(buildCloseupCode(0, 0, 0, 0, 0, 0).bytes.length, 2, 'ground lie routines');
  if (dAddr === undefined || gAddr === undefined || iAddr === undefined || cAddr === undefined) return space;
  o.image.write(dAddr, db); o.image.write(gAddr, gb); o.image.write(iAddr, ib);
  const code = buildCloseupCode(cAddr, o.table, dAddr, gAddr, iAddr, o.kinds.length);
  o.image.write(cAddr, code.bytes);
  o.image.write(CLOSEUP_SITES.script.addr, call(CLOSEUP_SITES.script.addr, code.script));
  o.image.write(CLOSEUP_SITES.icon.addr, call(CLOSEUP_SITES.icon.addr, code.icon));
  return undefined;
}

/**
 * Trees on holes with a ground colour (docs/format/custom-themes.md): the leaves of the game's own trees turn
 * snow covered, sun-bleached or autumn coloured. Only palettes change, trunks and the shadows seen from above
 * keep their colours.
 *
 * Every tree asks the palette allocator (0xB9A22, d1 = bank) for its palette, and the canopy that covers the
 * ball asks the list loader (0xB9BDE). The patch puts a routine before those calls which looks the bank up in
 * the hole's list {bank, new bank}. Two of the calls may already belong to the custom object patch; ours runs
 * first and passes on to it, so a custom object still sets its own palette.
 * Colours are computed from the user's ROM at export time; only our target colours are stored here.
 */
import type { P1Image } from '../rom/p1';
import { readBankPalette, type Rgb5Color } from '../gfx/palette';
import { Asm, D, A, abs, idx, inc, ind, disp } from '../patches/asm';
import { canopyCodeSize } from '../patches/canopy-hook';
import { groundColour, nightColour, pickGround, type GroundKind } from './ground';

const PALETTE_ALLOC = 0xb9a22, LIST_LOADER = 0xb9bde;
/** Instructions "moveq #bank,d1" of the flight view, and the leaf entries of the palette: round tree, conifer (also the large one), palm. */
const FLIGHT_BANKS = [{ types: [4], insn: 0x30e2, from: 2, to: 7 }, { types: [5, 0x0c], insn: 0x30f0, from: 2, to: 7 }, { types: [0x0a], insn: 0x30fe, from: 2, to: 5 }] as const;
/** 3D view: {distance, bank} lists of the round tree, the conifer and the palm, two of 6 entries each; and the bank of the large conifer. */
const VIEW_LISTS = [0x67d1a, 0x67d4a, 0x67d7a] as const, VIEW_ENTRIES = 12, VIEW_LARGE_CONIFER = 0x67ca4;
/** Leaves that burst off a tree when the ball hits it: records {type, bank, frame.l}. */
const BURST_RECORDS = 0x6a11c;

/** jsr PALETTE_ALLOC of a tree: flight view, 3D view, large conifer (shadow, tree, 3D view), leaf burst. */
export const TREE_ALLOC_SITES = [0x3100, 0x678a2, 0x307c, 0x30b8, 0x67ca6, 0x6a07a] as const;
/** jsr LIST_LOADER of the canopy build, and the call that starts it (redirected by the mixed-canopy patch). */
export const CANOPY_LOAD_SITE = 0x809fa, CANOPY_BUILD_CALL = 0x584de, CANOPY_BUILD = 0x809c0;

type Ramp = readonly (readonly [t: number, r: number, g: number, b: number])[];
/** Leaf colours from the darkest shade (0) to the lightest (1). */
const LEAVES: Readonly<Record<GroundKind, Ramp>> = {
  snow: [[0, 14, 40, 42], [0.2, 48, 80, 92], [0.45, 148, 176, 202], [0.7, 224, 236, 248], [1, 255, 255, 255]],
  desert: [[0, 32, 34, 16], [0.5, 104, 106, 58], [1, 186, 184, 122]],
  dry: [[0, 54, 18, 8], [0.5, 152, 62, 16], [1, 236, 146, 40]],
  moonlit: [[0, 8, 16, 40], [0.2, 24, 42, 84], [0.45, 72, 100, 158], [0.7, 124, 156, 208], [1, 184, 208, 240]],
};
/** Seen from above two thirds of a crown is its darkest shade, so the flight view starts this far up the leaf colours. */
const FLIGHT_FLOOR = 0.32;
/** Part of the original colour that stays: far trees keep some of their haze. */
const KEEP = 0.12;

const light = (c: Rgb5Color): number => 2 * c.r + 4 * c.g + c.b;
const isLeaf = (c: Rgb5Color): boolean => c.g > c.r;

/**
 * One leaf shade in the colours of the ground. t = its place from the darkest (0) to the lightest (1) shade;
 * left out, it follows the green of the colour itself (for pictures whose palettes hold only a few leaf shades).
 */
export function leafColour(kind: GroundKind, c: Rgb5Color, t = Math.max(0, Math.min(1, (c.g - 3) / 20))): Rgb5Color {
  const ramp = LEAVES[kind];
  let k = 1; while (k < ramp.length - 1 && t > ramp[k]![0]) k++;
  const a = ramp[k - 1]!, b = ramp[k]!, f = (t - a[0]) / (b[0] - a[0]);
  const m = (j: 1 | 2 | 3, old: number) => Math.round((1 - KEEP) * (a[j] + (b[j] - a[j]) * f) / 255 * 31 + KEEP * old);
  return { r: m(1, c.r), g: m(2, c.g), b: m(3, c.b) };
}

/** Leaf entries from..to recoloured by their brightness within the palette; 'shade' entries (the shadow on the grass) take the ground's colour. */
export function treePalette(kind: GroundKind, pal: readonly Rgb5Color[], from: number, to: number, shade: readonly number[] = [], floor = 0): Rgb5Color[] {
  const leaves = pal.map((c, i) => ({ c, i })).filter(x => x.i >= from && x.i <= to && isLeaf(x.c));
  const lo = Math.min(...leaves.map(x => light(x.c))), hi = Math.max(...leaves.map(x => light(x.c)));
  // by night trunks are darker, and the shadow on the ground is blue instead of green
  const out = pal.map((c, i) => i && kind === 'moonlit' ? isLeaf(c) ? groundColour(kind, { r: 0, g: 0, b: 0 }) : nightColour(c) : { ...c });
  for (const { c, i } of leaves) {
    const own = hi > lo ? (light(c) - lo) / (hi - lo) : 1;
    out[i] = leafColour(kind, c, floor ? floor + (1 - floor) * own ** 0.6 : own);
  }
  for (const i of shade) if (isLeaf(pal[i]!)) out[i] = groundColour(kind, pal[i]!);
  return out;
}

/** Palette of a game tree seen from above (flight view, editor map; its shadow sprite included) on this ground; undefined for other object types. */
export function treeMapPalette(kind: GroundKind, type: number, pal: readonly Rgb5Color[]): Rgb5Color[] | undefined {
  const f = FLIGHT_BANKS.find(x => (x.types as readonly number[]).includes(type));
  return f && treePalette(kind, pal, f.from, f.to, [], FLIGHT_FLOOR);
}

/** The palettes trees use, by bank number, recoloured. */
export function treeGround(p1: P1Image, kind: GroundKind): { bank: number; palette: Rgb5Color[] }[] {
  const out = new Map<number, Rgb5Color[]>();
  const add = (bank: number, from: number, to: number, shade?: number[]) => { if (!out.has(bank)) out.set(bank, treePalette(kind, readBankPalette(p1, bank), from, to, shade)); };
  for (const f of FLIGHT_BANKS) { const bank = p1.u8(f.insn + 1); out.set(bank, treeMapPalette(kind, f.types[0], readBankPalette(p1, bank))!); }
  // entry 9, and 1 when it is the same colour, draw the shadow on the grass around the trunk; in the palm 1 is a glint on the leaves
  const view = (bank: number) => { const p = readBankPalette(p1, bank), same = p[1]!.r === p[9]!.r && p[1]!.g === p[9]!.g && p[1]!.b === p[9]!.b; add(bank, same ? 2 : 1, 8, same ? [1, 9] : [9]); };
  for (const list of VIEW_LISTS) for (let i = 0; i < VIEW_ENTRIES; i++) view(p1.u16(list + 4 * i + 2));
  view(p1.u16(VIEW_LARGE_CONIFER));
  for (let i = 0; i < 3; i++) add(p1.u16(BURST_RECORDS + 8 * i + 2), 1, 9);
  return [...out].map(([bank, palette]) => ({ bank, palette }));
}

const call = (at: number, to: number): Uint8Array => { const a = new Asm(at); a.jsr(to); return a.assemble().bytes; };
const holds = (p1: P1Image, at: number, bytes: Uint8Array): boolean => bytes.every((v, i) => p1.u8(at + i) === v);

export function checkTreeSites(p1: P1Image): void {
  const want: [number, number][] = [...TREE_ALLOC_SITES.map(s => [s, PALETTE_ALLOC] as [number, number]), [CANOPY_LOAD_SITE, LIST_LOADER], [CANOPY_BUILD_CALL, CANOPY_BUILD]];
  for (const [at, to] of want) if (!holds(p1, at, call(at, to))) throw new Error('patch site 0x' + at.toString(16) + ' (tree colours) does not hold the expected instruction; is this the original 200- ROM?');
}

/**
 * Bank lists: per ground number (0 = unchanged) {bank, new bank} pairs ended by 0xFFFF, after a table of
 * their addresses. pairs[0] belongs to ground number 1.
 */
export function encodeTreeLists(base: number, pairs: readonly (readonly (readonly [number, number])[])[]): Uint8Array {
  const all = [[], ...pairs], a = new Asm(base);
  let at = base + 4 * all.length;
  for (const l of all) { a.l(at); at += 4 * l.length + 2; }
  for (const l of all) { for (const [from, to] of l) a.w(from, to); a.w(0xffff); }
  return a.assemble().bytes;
}

/**
 * One entry per target: "translate d1, then go on to the target"; and the canopy loader. table: the shared
 * (slot, hole) ground table; lists: address of encodeTreeLists.
 */
export function buildTreeCode(base: number, table: number, lists: number, targets: readonly number[]): { bytes: Uint8Array; entries: number[]; canopy: number } {
  const a = new Asm(base), saved = (1 << 1) | (1 << 2) | (1 << 8);   // d1, d2, a0
  targets.forEach((t, i) => { a.label('entry' + i).bcc('sr', 'translate').jmp(t); });
  a.label('canopy');                                 // a0 = {slot, bank, 0xFFFF}; loads a changed copy from the stack
  a.move('l', A(0), { k: 'dec', n: 7 });
  a.move('w', disp(2, 0), D(1)).bcc('sr', 'translate');
  a.w(0x3f3c, 0xffff);                               // move.w #-1,-(a7)
  a.move('w', D(1), { k: 'dec', n: 7 }).move('w', ind(0), { k: 'dec', n: 7 });
  a.move('l', A(7), A(0)).jsr(LIST_LOADER);
  a.lea(disp(6, 7), 7).move('l', inc(7), A(0)).addq('l', 4, A(0)).rts();
  a.label('translate');
  a.push(saved);
  pickGround(a, table);
  a.lea(abs(lists), 0).move('l', idx(0, 0, 1), A(0));
  a.move('w', disp(2, 7), D(1));                     // the bank asked for (low word of the saved d1)
  a.label('next').move('w', inc(0), D(2)).bcc('mi', 'done').cmp('w', D(1), 2).bcc('eq', 'found').addq('l', 2, A(0)).bcc('ra', 'next');
  a.label('found').move('w', ind(0), disp(2, 7));
  a.label('done').pop(saved).rts();
  const r = a.assemble();
  return { bytes: r.bytes, entries: targets.map((_, i) => r.labels.get('entry' + i)!), canopy: r.labels.get('canopy')! };
}

/** Where the exported image loads the canopy palettes: the original routine, or the mixed-canopy patch when it is installed. */
export function canopyLoadSite(image: P1Image): number | undefined {
  const build = image.u32(CANOPY_BUILD_CALL + 2);
  if (build === CANOPY_BUILD) return CANOPY_LOAD_SITE;
  for (let at = build; at < build + canopyCodeSize(); at += 2) if (holds(image, at, call(at, LIST_LOADER))) return at;
  return undefined;
}

/**
 * Write the tree patch. table = the shared ground table, pairs = {bank, new bank} per ground kind. Runs after
 * the custom object and canopy patches and passes on to their hooks. Other scenery that asks 0xB9A22 for a
 * palette can share the routine: give its bank pairs in 'pairs' and its call sites in 'sites'. Returns false
 * when there is no room.
 */
export function writeTreePatch(image: P1Image, table: number, pairs: readonly (readonly (readonly [number, number])[])[],
  alloc: (size: number, align: number, label: string) => number | undefined, sites: readonly number[] = TREE_ALLOC_SITES): boolean {
  const targets = sites.map(s => image.u32(s + 2)), canopy = canopyLoadSite(image);
  const lAddr = alloc(encodeTreeLists(0, pairs).length, 2, 'ground tree palettes');
  const cAddr = alloc(buildTreeCode(0, 0, 0, targets).bytes.length, 2, 'ground tree routine');
  if (lAddr === undefined || cAddr === undefined) return false;
  image.write(lAddr, encodeTreeLists(lAddr, pairs));
  const code = buildTreeCode(cAddr, table, lAddr, targets);
  image.write(cAddr, code.bytes);
  sites.forEach((s, i) => image.write(s, call(s, code.entries[i]!)));
  if (canopy !== undefined) image.write(canopy, call(canopy, code.canopy));
  return true;
}

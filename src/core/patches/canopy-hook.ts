/**
 * Tree canopy overlay for mixed tree types (our own code).
 *
 * When the ball flies behind a tree the game draws a canopy overlay: 20 small sprite objects
 * (3 columns each, 60 hardware sprites allocated at 0x584D0) built once per shot by 0x809C0 from ONE
 * tile panel chosen by the slot's tree type (0x10D4C0: 4 -> 0x8AC30 + palette bank 0x30, 5 -> 0x8AC4A +
 * 0x32, else 0x8B12C + 0x4A, all into palette slot 0x2F). Each frame, every tree actor in view inserts
 * a node {next, y, x} into one y-sorted list (0x80B36) and a task (0x80AAA) moves one object onto each
 * node. With trees of several types in one hole the other types get the wrong canopy.
 *
 * Replacement: build scans the current hole's object list for tree types 4 / 5 / 0xA and splits the 20
 * objects into up to three groups, one per type present (4 each plus the rest shared in proportion
 * to the number of trees of each type), each with its own panel
 * and palette slot (0x2F, 0x3B, 0x3C; 0x3B-0x3D were never used in round palette dumps of all four
 * courses). Insert routes each tree to its type's list (type byte of the actor's object record at
 * 40(a6)), refresh moves each group's objects and hides the unused ones. State lives in 44 bytes of work
 * RAM at 0x1000D4 (an unreferenced gap before the boot task nodes).
 *
 * Sites (checked before writing):
 *   0x584DE jsr 0x809C0 -> jsr build      0x2F1C jsr 0x80A7C -> jsr arm
 *   0x3154  jsr 0x80B36 -> jsr insert     0x80AAA move.w 0x10EDA0,d0 -> jmp refresh
 */
import type { P1Image } from '../rom/p1';
import { Asm, D, A, ind, disp, abs, imm, idx } from './asm';
void idx;

export const CANOPY_STATE = 0x1000d4;
export const CANOPY_STATE_SIZE = 44;
const S = CANOPY_STATE;
const GS = 14;
const G = (g: number) => S + 2 + GS * g; // {+0 head.l, +4 panel.l, +8 scb3.w, +10 objects.b, +11 type.b, +12 trees in the hole.w}
const SENTINEL = 0x10ecf0, POOL = 0x10ecf8, FREE = 0x10ece4, COUNT = 0x10ece2, HEAD = 0x10ece8;
const SPRITE_BASE = 0x10eda0, HOLE_PTR = 0x10707a, SLOT_TREE = 0x10d4c0;
const PAL_STREAM = 0xb9bde;
const VRAM = 0x3c0000;

export const CANOPY_TYPES: readonly { type: number; bank: number; panel: number }[] = [
  { type: 4, bank: 0x30, panel: 0x8ac30 },
  { type: 5, bank: 0x32, panel: 0x8ac4a },
  { type: 0x0a, bank: 0x4a, panel: 0x8b12c },
];
export const CANOPY_SLOTS = [0x2f, 0x3b, 0x3c];

const SITES = {
  build: { addr: 0x584de, orig: [0x4eb9, 0x0008, 0x09c0] },
  arm: { addr: 0x2f1c, orig: [0x4eb9, 0x0008, 0x0a7c] },
  insert: { addr: 0x3154, orig: [0x4eb9, 0x0008, 0x0b36] },
  refresh: { addr: 0x80aaa, orig: [0x3039, 0x0010, 0xeda0] },
};
/** the original selection code at 0x809C0..0x809F4 (re-encoded) that our type table mirrors */
const ORIG_SELECT = [0x41fa, 0xffec, 0x45f9, 0x0008, 0xac30, 0x3039, 0x0010, 0xd4c0, 0x0c40, 0x0004, 0x6700, 0x001e,
  0x41fa, 0xffda, 0x45f9, 0x0008, 0xac4a, 0x0c40, 0x0005, 0x6700, 0x000c, 0x41fa, 0xffce, 0x45f9, 0x0008, 0xb12c];

export function checkCanopySites(p1: P1Image): void {
  for (const [name, s] of Object.entries(SITES)) for (let i = 0; i < s.orig.length; i++) if (p1.u16(s.addr + 2 * i) !== s.orig[i])
    throw new Error('canopy patch site ' + name + ' (0x' + s.addr.toString(16) + ') does not hold the expected instruction; is this the original 200- ROM?');
  for (let i = 0; i < ORIG_SELECT.length; i++) if (p1.u16(0x809c0 + 2 * i) !== ORIG_SELECT[i])
    throw new Error('canopy panel selection at 0x809c0 is not the expected code');
  // palette streams {0x2F, bank, -1} at 0x809AE / 0x809B4 / 0x809BA
  CANOPY_TYPES.forEach((t, i) => {
    const a = 0x809ae + 6 * i;
    if (p1.u16(a) !== 0x2f || p1.u16(a + 2) !== t.bank || p1.u16(a + 4) !== 0xffff) throw new Error('canopy palette stream mismatch at 0x' + a.toString(16));
  });
}

const DATA_TYPES = 0, DATA_STREAMS = 24, DATA_SIZE = 24 + 54;

export function buildCanopyHook(base: number): { bytes: Uint8Array; sites: { addr: number; bytes: Uint8Array; what: string }[]; labels: Map<string, number> } {
  if (base & 1) throw new Error('canopy code must be word aligned');
  const types = base + DATA_TYPES, streams = base + DATA_STREAMS;
  const a = new Asm(base);
  // ---- data
  for (const t of CANOPY_TYPES) a.w(t.type, t.bank).l(t.panel);
  for (let g = 0; g < 3; g++) for (const t of CANOPY_TYPES) a.w(CANOPY_SLOTS[g]!, t.bank, 0xffff);

  // ---- build (replaces jsr 0x809C0; may clobber d0-d7/a0-a2 like the original)
  a.label('build');
  a.push(maskA(4));
  a.clr('w', abs(S));
  for (let g = 0; g < 3; g++) a.clr('w', abs(G(g) + 12));
  a.move('l', abs(HOLE_PTR), A(0));
  a.move('l', disp(6, 0), A(0));
  a.label('scan');
  a.move('b', ind(0), D(0)).bcc('mi', 'scanDone');
  a.bcc('sr', 'addType');
  a.addq('l', 6, A(0)).bcc('ra', 'scan');
  a.label('scanDone');
  a.tst('w', abs(S)).bcc('ne', 'have');
  a.move('w', abs(SLOT_TREE), D(0)).bcc('sr', 'addType');
  a.tst('w', abs(S)).bcc('ne', 'have');
  a.moveq(0x0a, 0).bcc('sr', 'addType');
  a.label('have');
  // objects per group: 4 each, the rest (20 - 4 * groups) shared in proportion to the trees of each type
  a.moveq(0, 2).lea(abs(G(0)), 1).move('w', abs(S), D(1)).subq('w', 1, D(1));
  a.label('sum');
  a.add('w', disp(12, 1), 2).lea(disp(GS, 1), 1).dbra(1, 'sum');
  a.moveq(20, 3).move('w', abs(S), D(1)).lslw(2, 1).sub('w', D(1), 3);
  a.moveq(20, 4).lea(abs(G(0)), 1).move('w', abs(S), D(1)).subq('w', 2, D(1)).bcc('mi', 'last');
  a.label('share');
  a.move('w', disp(12, 1), D(0)).mulu(D(3), 0).divu(D(2), 0).addq('w', 4, D(0));
  a.move('b', D(0), disp(10, 1)).sub('w', D(0), 4).lea(disp(GS, 1), 1).dbra(1, 'share');
  a.label('last');
  a.move('b', D(4), disp(10, 1));
  a.moveq(0, 3);
  a.lea(abs(G(0)), 2).move('w', imm(CANOPY_SLOTS[0]! << 8), D(6)).lea(abs(streams), 4).bcc('sr', 'setup');
  a.cmpi('w', 2, abs(S)).bcc('cs', 'bDone');
  a.lea(abs(G(1)), 2).move('w', imm(CANOPY_SLOTS[1]! << 8), D(6)).lea(abs(streams + 18), 4).bcc('sr', 'setup');
  a.cmpi('w', 3, abs(S)).bcc('cs', 'bDone');
  a.lea(abs(G(2)), 2).move('w', imm(CANOPY_SLOTS[2]! << 8), D(6)).lea(abs(streams + 36), 4).bcc('sr', 'setup');
  a.label('bDone');
  a.pop(maskA(4));
  a.bcc('ra', 'arm');

  // addType: d0.b = object type; adds a group for tree types not seen yet (uses d1, a1)
  a.label('addType');
  a.lea(abs(types), 1).moveq(2, 1);
  a.label('at1');
  a.cmp('b', disp(1, 1), 0).bcc('eq', 'atFound');
  a.addq('l', 8, A(1)).dbra(1, 'at1');
  a.rts();
  a.label('atFound');
  a.lea(abs(G(0)), 1);
  a.move('w', abs(S), D(1)).bcc('eq', 'atAdd');
  a.subq('w', 1, D(1));
  a.label('at2');
  a.cmp('b', disp(11, 1), 0).bcc('eq', 'atCount');
  a.lea(disp(GS, 1), 1).dbra(1, 'at2');
  a.label('atAdd');
  a.cmpi('w', 3, abs(S)).bcc('cc', 'atRet');
  a.move('b', D(0), disp(11, 1));
  a.addq('w', 1, abs(S));
  a.label('atCount');
  a.addq('w', 1, disp(12, 1));
  a.label('atRet');
  a.rts();

  // setup: a2 = group, d6 = attribute word (palette slot << 8), a4 = the group's 3 palette streams,
  // d3 = first sprite (relative to 0x10EDA0); returns d3 advanced past the group's sprites
  a.label('setup');
  a.move('b', disp(11, 2), D(0));
  a.lea(abs(types), 1).move('l', A(4), A(0)).moveq(2, 1);
  a.label('sg1');
  a.cmp('b', disp(1, 1), 0).bcc('eq', 'sgFound');
  a.addq('l', 8, A(1)).addq('l', 6, A(0)).dbra(1, 'sg1');
  a.lea(abs(types + 16), 1).lea(disp(12, 4), 0); // not a tree type: use the last (0xA) entry, like the original 'else'
  a.label('sgFound');
  a.move('l', disp(4, 1), disp(4, 2));
  a.push(maskD(3, 4, 5, 6, 7) | maskA(2, 4));
  a.jsr(PAL_STREAM);
  a.pop(maskD(3, 4, 5, 6, 7) | maskA(2, 4));
  a.move('w', abs(SPRITE_BASE), D(5)).add('w', D(3), 5);
  a.move('w', D(5), D(0)).addq('w', 1, D(0)).lslw(6, 0);
  a.addi('w', 0x8201, D(5)).move('w', D(5), disp(8, 2));
  a.move('l', disp(4, 2), A(0));
  a.move('w', D(6), D(4));
  a.moveq(0, 7).move('b', disp(10, 2), D(7)).subq('w', 1, D(7)).bcc('mi', 'sgRet');
  a.push(maskD(3) | maskA(2));
  a.bcc('sr', 'objs');
  a.pop(maskD(3) | maskA(2));
  a.moveq(0, 0).move('b', disp(6, 0), D(0));
  a.moveq(0, 1).move('b', disp(10, 2), D(1));
  a.mulu(D(1), 0).add('w', D(0), 3);
  a.label('sgRet');
  a.rts();

  // objs: a0 = panel, d0 = SCB1 address, d5 = SCB3 address, d4 = tile attribute, d7 = objects - 1
  a.label('objs');
  a.label('oObj');
  a.moveq(0, 6).lea(disp(8, 0), 1);
  a.moveq(0, 1).move('b', disp(6, 0), D(1)).subq('w', 1, D(1));
  a.label('oCol');
  a.move('w', D(0), { k: 'dec', n: 7 });
  a.movemWToAbs(maskD(5, 6), VRAM);
  a.moveq(0x40, 6);
  a.moveq(0, 2).move('b', disp(7, 0), D(2)).subq('w', 1, D(2));
  a.label('oRow');
  a.move('w', { k: 'inc', n: 1 }, D(3));
  a.movemWToAbs(maskD(0, 3), VRAM).addq('w', 1, D(0));
  a.movemWToAbs(maskD(0, 4), VRAM).addq('w', 1, D(0));
  a.dbra(2, 'oRow');
  a.move('w', { k: 'inc', n: 7 }, D(0)).addi('w', 0x40, D(0)).addq('w', 1, D(5));
  a.dbra(1, 'oCol');
  a.dbra(7, 'oObj');
  a.rts();

  // ---- arm (replaces jsr 0x80A7C): empty lists, 20 free nodes
  a.label('arm');
  a.move('b', imm(0x14), abs(COUNT));
  for (const adr of [HEAD, G(0), G(1), G(2)]) a.move('l', imm(SENTINEL), abs(adr));
  a.clr('w', abs(SENTINEL + 4));
  a.move('l', imm(POOL), abs(FREE));
  a.rts();

  // ---- insert (replaces jsr 0x80B36; a6 = tree actor, 40(a6) = its object record)
  a.label('insert');
  a.subq('b', 1, abs(COUNT)).bcc('mi', 'insRet');
  a.push(maskD(1));
  a.move('l', disp(0x40, 6), A(0)).move('b', ind(0), D(0));
  a.lea(abs(G(0)), 2).move('w', abs(S), D(1)).subq('w', 1, D(1)).bcc('mi', 'insG0');
  a.label('ins1');
  a.cmp('b', disp(11, 2), 0).bcc('eq', 'insGo');
  a.lea(disp(GS, 2), 2).dbra(1, 'ins1');
  a.label('insG0');
  a.lea(abs(G(0)), 2);
  a.label('insGo');
  a.pop(maskD(1));
  a.move('l', abs(FREE), A(1)).addi('w', 8, abs(FREE + 2));
  a.move('w', disp(0x32, 6), D(0));
  a.move('l', A(2), A(0));
  a.label('insWalk');
  a.move('l', A(0), A(2)).move('l', ind(0), A(0));
  a.cmp('w', disp(4, 0), 0).bcc('cs', 'insWalk');
  a.move('l', A(0), ind(1)).move('l', A(1), ind(2));
  a.move('w', D(0), disp(4, 1)).move('w', disp(0x30, 6), disp(6, 1));
  a.label('insRet');
  a.rts();

  // ---- refresh (jumped to from the per-frame task at 0x80AAA)
  a.label('refresh');
  a.lea(abs(G(0)), 2).bcc('sr', 'rGroup');
  a.cmpi('w', 2, abs(S)).bcc('cs', 'rDone');
  a.lea(abs(G(1)), 2).bcc('sr', 'rGroup');
  a.cmpi('w', 3, abs(S)).bcc('cs', 'rDone');
  a.lea(abs(G(2)), 2).bcc('sr', 'rGroup');
  a.label('rDone');
  a.bcc('ra', 'arm');
  a.label('rGroup');
  a.move('w', disp(8, 2), D(0)).move('w', D(0), D(1)).addi('w', 0x200, D(1));
  a.move('l', disp(4, 2), A(0));
  a.moveq(0, 4).move('b', disp(6, 0), D(4));
  a.moveq(0, 5).move('b', disp(7, 0), D(5));
  a.move('w', disp(2, 0), D(6)).move('w', disp(4, 0), D(7));
  a.moveq(0, 3).move('b', disp(10, 2), D(3)).subq('w', 1, D(3)).bcc('mi', 'rRet');
  a.move('l', ind(2), A(1));
  a.label('rLoop');
  a.move('w', disp(4, 1), D(2)).bcc('eq', 'rHide');
  a.add('w', D(7), 2).lslw(7, 2).add('b', D(5), 2);
  a.movemWToAbs(maskD(0, 2), VRAM).add('w', D(4), 0);
  a.move('w', disp(6, 1), D(2)).add('w', D(6), 2).lslw(7, 2);
  a.movemWToAbs(maskD(1, 2), VRAM).add('w', D(4), 1);
  a.move('l', ind(1), A(1));
  a.dbra(3, 'rLoop');
  a.rts();
  a.label('rHide');
  a.move('w', imm(0x8000), D(2));
  a.label('rH1');
  a.movemWToAbs(maskD(0, 2), VRAM).add('w', D(4), 0);
  a.dbra(3, 'rH1');
  a.label('rRet');
  a.rts();

  const { bytes, labels } = a.assemble();
  if (labels.get('build')! !== base + DATA_SIZE) throw new Error('canopy layout');
  const jsr = (t: number) => new Uint8Array([0x4e, 0xb9, (t >>> 24) & 0xff, (t >>> 16) & 0xff, (t >>> 8) & 0xff, t & 0xff]);
  const jmp = (t: number) => { const b = jsr(t); b[1] = 0xf9; return b; };
  const L = (n: string) => labels.get(n)!;
  return {
    bytes, labels,
    sites: [
      { addr: SITES.build.addr, bytes: jsr(L('build')), what: 'canopy build per shot' },
      { addr: SITES.arm.addr, bytes: jsr(L('arm')), what: 'canopy list arm per frame' },
      { addr: SITES.insert.addr, bytes: jsr(L('insert')), what: 'canopy node insert by tree actors' },
      { addr: SITES.refresh.addr, bytes: jmp(L('refresh')), what: 'canopy per-frame refresh' },
    ],
  };
}

export function canopyCodeSize(): number { return buildCanopyHook(0).bytes.length; }

function maskD(...n: number[]): number { return n.reduce((m, x) => m | (1 << x), 0); }
function maskA(...n: number[]): number { return n.reduce((m, x) => m | (1 << (8 + x)), 0); }

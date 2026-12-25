/**
 * Patch code for the two scene pictures the game draws by code (our own routines; the course intro only needs
 * other table entries). Each routine looks the slot up in a table {palette list, cell map} of four entries,
 * 0 = the slot keeps the original screen.
 *
 * - CLUB_SITE 0x782E6, start of the ranking screen: with a picture, load its palettes, draw its 20 x 7 cells
 *   where the original draws the 20 x 6 sky band (the seventh row covers the lawn strip) and go on at 0x78356.
 * - CLUB_ACTORS_SITE 0x7839C, where the screen starts the sprites of the house and the trees: with a picture,
 *   go on at 0x783BA, which also skips the lawn strip and the roof snow of the ground colours (site 0x783B0).
 * - REACTION_SITE 0x7B5A2, start of the reaction backdrop: with a picture, load its palettes, draw its 32 x 16
 *   cells (20 of the picture, then its mirror image, since the game slowly pans this backdrop) without the
 *   original's random sideways start and return to the caller. Without one the routine runs
 *   the instruction the site held (the original one, or the call the round theme patch put there).
 */
import type { P1Image } from '../rom/p1';
import { Asm, D, A, abs, disp, idx, imm, inc, dec, ind } from '../patches/asm';
import { COURSE_INDEX } from '../patches/theme-hook';

export const LIST_LOADER = 0xb9bde, SPAWN_CHILD = 0x4c6;
const SPRITE_COLUMNS = 0xd142, MAP_BLIT = 0xd1ee, PLACE_COLUMNS = 0xd3ec, DRAW_MAP = 0xd2ce, RANDOM = 0x568c2;
export const CLUB_SITE = 0x782e6, CLUB_AFTER_BAND = 0x78356;
export const CLUB_ACTORS_SITE = 0x7839c, CLUB_AFTER_ACTORS = 0x783ba;
const HOUSE_ACTOR = 0x78a5a, TREES_ACTOR = 0x78a3e;
export const REACTION_SITE = 0x7b5a2;
export const SCENE_COLUMNS = 20;
/** The reaction backdrop is a ring of 32 columns that the game moves left by a pixel every few frames. */
export const REACTION_COLUMNS = 32;
/** Hardware y of the ranking screen's window (the original band's own value). */
const CLUB_Y = 0x1c0;

const code = (addr: number, f: (a: Asm) => void) => { const a = new Asm(addr); f(a); return a.assemble().bytes; };

/** The instructions each site holds in the original game, as our assembler encodes them. */
export function sceneSites(): { addr: number; original: Uint8Array; what: string }[] {
  return [
    { addr: CLUB_SITE, what: 'ranking screen', original: code(CLUB_SITE, a => a.move('w', abs(COURSE_INDEX), D(0)).lslw(2, 0)) },
    { addr: CLUB_ACTORS_SITE, what: 'clubhouse sprites', original: code(CLUB_ACTORS_SITE, a => a.w(0x43fa, HOUSE_ACTOR - (CLUB_ACTORS_SITE + 2)).jsr(SPAWN_CHILD).w(0x43fa, TREES_ACTOR - (CLUB_ACTORS_SITE + 12)).jsr(SPAWN_CHILD)) },
    { addr: REACTION_SITE, what: 'reaction screen', original: code(REACTION_SITE, a => a.move('w', abs(COURSE_INDEX), D(5))) },
  ];
}

export function checkSceneSites(p1: P1Image): void {
  for (const s of sceneSites()) {
    const got = p1.slice(s.addr, s.original.length);
    if (s.original.some((v, i) => got[i] !== v)) throw new Error('patch site 0x' + s.addr.toString(16) + ' (' + s.what + ') does not hold the expected instructions; is this the original 200- ROM?');
  }
}

/** a0 = the slot's entry in 'table', flags set from its cell map (eq = none); uses d1. */
function entry(a: Asm, table: number): void {
  a.move('w', abs(COURSE_INDEX), D(1)); a.andi('w', 3, D(1)); a.lslw(3, 1);
  a.lea(abs(table), 0); a.lea(idx(0, 0, 1), 0); a.tst('l', disp(4, 0));
}
/** Leave the cell map on the stack and load the entry's palettes. */
function palettes(a: Asm): void { a.move('l', disp(4, 0), dec(7)); a.move('l', ind(0), A(0)); a.jsr(LIST_LOADER); }

export interface SceneHooks { club: number; actors: number }

/** The ranking screen's routines at 'base'. */
export function buildClubCode(base: number, table: number): { bytes: Uint8Array; hooks: SceneHooks } {
  const a = new Asm(base);
  a.label('club'); entry(a, table); a.bcc('ne', 'draw');
  a.move('w', abs(COURSE_INDEX), D(0)); a.lslw(2, 0); a.rts();
  a.label('draw'); palettes(a);
  a.moveq(SCENE_COLUMNS, 0); a.jsr(SPRITE_COLUMNS);                      // d0, d1 = first and last sprite
  a.move('l', inc(7), A(0)); a.move('w', D(0), dec(7)); a.move('w', D(1), dec(7));
  a.moveq(0, 1); a.moveq(0, 2); a.moveq(7, 3); a.move('l', imm(0x70000 | SCENE_COLUMNS), D(4));
  a.move('w', D(0), D(5)); a.move('w', D(0), D(6)); a.addi('w', SCENE_COLUMNS - 1, D(6)); a.moveq(0, 7);
  a.jsr(MAP_BLIT);
  a.move('w', inc(7), D(1)); a.move('w', inc(7), D(0));
  a.moveq(0, 2); a.move('w', imm(CLUB_Y), D(3)); a.moveq(7, 4); a.moveq(-1, 5); a.moveq(0, 6); a.moveq(0, 7);
  a.jsr(PLACE_COLUMNS);
  a.addq('l', 4, A(7)); a.jmp(CLUB_AFTER_BAND);
  a.label('actors'); entry(a, table); a.bcc('ne', 'none');
  a.lea(abs(HOUSE_ACTOR), 1); a.jsr(SPAWN_CHILD); a.lea(abs(TREES_ACTOR), 1); a.jmp(SPAWN_CHILD);
  a.label('none'); a.addq('l', 4, A(7)); a.jmp(CLUB_AFTER_ACTORS);
  const r = a.assemble();
  return { bytes: r.bytes, hooks: { club: r.labels.get('club')!, actors: r.labels.get('actors')! } };
}

/** The reaction screen's routine at 'base'; 'replaced' = the six bytes the site holds now. */
export function buildReactionCode(base: number, table: number, replaced: Uint8Array): Uint8Array {
  if (replaced.length !== 6) throw new Error('the reaction site is one instruction of six bytes');
  const a = new Asm(base);
  entry(a, table); a.bcc('ne', 'draw');
  a.b(...replaced); a.rts();
  a.label('draw'); palettes(a);
  a.jsr(RANDOM);                                                          // the original takes one number here
  a.move('l', inc(7), A(0)); a.addq('l', 4, A(7));
  a.moveq(REACTION_COLUMNS, 0); a.moveq(16, 1); a.moveq(0, 2); a.moveq(0, 3); a.moveq(0, 4);
  a.jmp(DRAW_MAP);
  return a.assemble().bytes;
}

export function clubSiteBytes(h: SceneHooks): { addr: number; bytes: Uint8Array }[] {
  return [
    { addr: CLUB_SITE, bytes: code(CLUB_SITE, a => a.jsr(h.club).nop()) },
    { addr: CLUB_ACTORS_SITE, bytes: code(CLUB_ACTORS_SITE, a => { a.jsr(h.actors); for (let i = 0; i < 7; i++) a.nop(); }) },
  ];
}
export const reactionSiteBytes = (hook: number): Uint8Array => code(REACTION_SITE, a => a.jsr(hook));

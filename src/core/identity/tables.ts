/**
 * Addresses of everything that shows a course's identity (name and pictures), per slot.
 * Evidence: docs/format/identity.md and docs/format/artwork.md. Values are read from the
 * user's ROM at run time; only addresses and layouts live here.
 */
import type { P1Image } from '../rom/p1';
import { readCourseEntry, COURSE_TABLE_ENTRY_SIZE, courseTableAddr } from '../course/directory';

/** Best-score table course names: 9-byte records (ASCII, 0xFE end, 0xFF pad). */
export const BEST_SCORE_NAMES = 0x745ce;
export const BEST_SCORE_NAME_STRIDE = 9;
export const BEST_SCORE_NAME_MAX = 8;
/** Memory-card country names: 4 longs pointing at fix-word strings ended by 0xFFFF. */
export const MEMCARD_NAME_PTRS = 0x863b0;
/** Hole yardage: 3 ASCII characters per hole, 0x36 bytes per course. */
export const YARDAGE_TABLE = 0x7a9e0;
export const YARDAGE_STRIDE = 0x36;
/** 3D hole pictures: 72 frame pointers, (slot * 18 + hole - 1) * 4; palette is fixed. */
export const HOLE_PICTURES = 0x7a74c;
export const HOLE_PICTURE_PALETTE = 0x1c7;
/** Hole-strip x nudges for the hole intro board: {u16 key = slot << 8 | hole, s16 dx}, ended by a negative key. */
export const STRIP_NUDGES = 0x7a86c;
/** Palette of the hole strip (course table +4 frame), on the board and in the round HUD. */
export const STRIP_PALETTE = 0x26;
/** Palette of the round HUD "nnnY PARn" label (course table +0xC frame). */
export const HUD_LABEL_PALETTE = 0x19;
/** Scorecard par rows: two frame pointers per slot (front nine, back nine), palette fixed. */
export const PAR_ROWS = 0x77520;
export const PAR_ROW_PALETTE = 0x198;
/** Course logo: emblem frames, text frames, palette pairs {emblem, text}. */
export const LOGO_EMBLEMS = 0x77540;
export const LOGO_TEXTS = 0x77550;
export const LOGO_PALETTES = 0x77560;
/** Tournament title banners (stroke play / match play) and their palettes. */
export const BANNERS_STROKE = 0x77632;
export const BANNERS_MATCH = 0x7764a;
export const BANNER_STROKE_PALETTES = 0x77642;
export const BANNER_MATCH_PALETTES = 0x7765a;
/** Course-select centre panel: per country table 4 records x 24 bytes {map, emblem, text, label frames, x, y, emblem pal, text pal}. */
export const PANEL_TABLES = [0x6b4c8, 0x6b528, 0x6b588] as const;
export const PANEL_RECORD_SIZE = 24;
export const PANEL_MAP_PALETTE = 0x157;
export const PANEL_LABEL_PALETTE = 0x158;
/** Course-select cards: per country table 4 records x 0x12 bytes {x, y, photo frame, x0, y0, photo palette, name frame}. */
export const CARD_TABLES = [0x6adcc, 0x6ae14, 0x6ae5c] as const;
export const CARD_RECORD_SIZE = 0x12;
export const CARD_NAME_PALETTE = 0x156;
/** Card slot -> course index, per country (same order as CARD_TABLES / PANEL_TABLES). */
export const CARD_SLOT_TABLES = [0x6b156, 0x6b15e, 0x6b166] as const;

export const SLOT_COUNT = 4;

export interface CardRef { table: number; record: number; addr: number }
export interface PanelRef { table: number; record: number; addr: number }

/** Card records showing course 'slot' (one per country table). */
export function cardRecords(p1: P1Image, slot: number): CardRef[] {
  const out: CardRef[] = [];
  CARD_TABLES.forEach((t, ti) => {
    for (let r = 0; r < 4; r++) if (p1.u16(CARD_SLOT_TABLES[ti]! + 2 * r) === slot) out.push({ table: t, record: r, addr: t + CARD_RECORD_SIZE * r });
  });
  return out;
}

/** Centre-panel records showing course 'slot' (matched by the slot's logo emblem frame). */
export function panelRecords(p1: P1Image, slot: number, original: P1Image = p1): PanelRef[] {
  const emblem = original.u32(LOGO_EMBLEMS + 4 * slot);
  const out: PanelRef[] = [];
  for (const t of PANEL_TABLES) for (let r = 0; r < 4; r++) {
    const a = t + PANEL_RECORD_SIZE * r;
    if (original.u32(a + 4) === emblem) out.push({ table: t, record: r, addr: a });
  }
  return out;
}

/** Every frame pointer location that belongs to one slot's identity art. */
export interface IdentityFrameSlot { key: string; ptrAddr: number[]; frame: number; palette?: number }

export function identityFrames(p1: P1Image, slot: number): IdentityFrameSlot[] {
  const out: IdentityFrameSlot[] = [];
  const tab = courseTableAddr(p1, slot);
  for (let h = 1; h <= 18; h++) {
    out.push({ key: 'holePicture/' + h, ptrAddr: [HOLE_PICTURES + 4 * (slot * 18 + h - 1)], frame: p1.u32(HOLE_PICTURES + 4 * (slot * 18 + h - 1)), palette: HOLE_PICTURE_PALETTE });
    const e = readCourseEntry(p1, slot, h);
    const strip = [tab + COURSE_TABLE_ENTRY_SIZE * h + 4];
    if (h === 1 && p1.u32(tab + 4) === e.frameA) strip.push(tab + 4);
    out.push({ key: 'strip/' + h, ptrAddr: strip, frame: e.frameA, palette: STRIP_PALETTE });
    const lab = [tab + COURSE_TABLE_ENTRY_SIZE * h + 0xc];
    if (h === 1 && p1.u32(tab + 0xc) === e.frameB) lab.push(tab + 0xc);
    out.push({ key: 'hudLabel/' + h, ptrAddr: lab, frame: e.frameB, palette: HUD_LABEL_PALETTE });
  }
  out.push({ key: 'parRow/front', ptrAddr: [PAR_ROWS + 8 * slot], frame: p1.u32(PAR_ROWS + 8 * slot), palette: PAR_ROW_PALETTE });
  out.push({ key: 'parRow/back', ptrAddr: [PAR_ROWS + 8 * slot + 4], frame: p1.u32(PAR_ROWS + 8 * slot + 4), palette: PAR_ROW_PALETTE });
  out.push({ key: 'banner/stroke', ptrAddr: [BANNERS_STROKE + 4 * slot], frame: p1.u32(BANNERS_STROKE + 4 * slot), palette: p1.u16(BANNER_STROKE_PALETTES + 2 * slot) });
  out.push({ key: 'banner/match', ptrAddr: [BANNERS_MATCH + 4 * slot], frame: p1.u32(BANNERS_MATCH + 4 * slot), palette: p1.u16(BANNER_MATCH_PALETTES + 2 * slot) });
  const panels = panelRecords(p1, slot);
  out.push({ key: 'logo/emblem', ptrAddr: [LOGO_EMBLEMS + 4 * slot, ...panels.map(p => p.addr + 4)], frame: p1.u32(LOGO_EMBLEMS + 4 * slot), palette: p1.u16(LOGO_PALETTES + 4 * slot) });
  out.push({ key: 'logo/text', ptrAddr: [LOGO_TEXTS + 4 * slot, ...panels.map(p => p.addr + 8)], frame: p1.u32(LOGO_TEXTS + 4 * slot), palette: p1.u16(LOGO_PALETTES + 4 * slot + 2) });
  if (panels.length) {
    out.push({ key: 'panel/map', ptrAddr: panels.map(p => p.addr), frame: p1.u32(panels[0]!.addr), palette: PANEL_MAP_PALETTE });
    out.push({ key: 'panel/label', ptrAddr: panels.map(p => p.addr + 0xc), frame: p1.u32(panels[0]!.addr + 0xc), palette: PANEL_LABEL_PALETTE });
  }
  const cards = cardRecords(p1, slot);
  if (cards.length) {
    out.push({ key: 'card/photo', ptrAddr: cards.map(c => c.addr + 4), frame: p1.u32(cards[0]!.addr + 4), palette: p1.u16(cards[0]!.addr + 0xc) });
    out.push({ key: 'card/name', ptrAddr: cards.map(c => c.addr + 0xe), frame: p1.u32(cards[0]!.addr + 0xe), palette: CARD_NAME_PALETTE });
  }
  return out;
}

/** Strip nudge records of one slot: {addr of record, hole, dx}. */
export function stripNudges(p1: P1Image, slot: number): { addr: number; hole: number; dx: number }[] {
  const out: { addr: number; hole: number; dx: number }[] = [];
  for (let a = STRIP_NUDGES; ; a += 4) {
    const key = p1.u16(a);
    if (key & 0x8000) break;
    if ((key >> 8) === slot) out.push({ addr: a, hole: key & 0xff, dx: p1.s16(a + 2) });
    if (a > STRIP_NUDGES + 4 * 200) break;
  }
  return out;
}

/** Course intro records: per course {palette stream, scenery record, second scenery record or 0}. */
export const COURSE_INTRO_RECORDS = 0x6b28e;
export const COURSE_INTRO_STRIDE = 12;
/** Best-score screen scenery: cell map and palette stream per course (longs). */
export const SCENERY_MAPS = 0x74570;
export const SCENERY_PALETTES = 0x74580;
/** Centre-panel record fields: label x / y (words); the map is drawn at a fixed position. */
export const PANEL_LABEL_X = 0x10;
export const PANEL_LABEL_Y = 0x12;
export const PANEL_MAP_X = 0xa0;
export const PANEL_MAP_Y = 0x158;

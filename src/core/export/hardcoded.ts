/**
 * Hole-specific behaviour hard-coded in the game program follows the holes on export
 * (docs/format/hardcoded.md): the hole flags (wind indicator position, distance-marker special case)
 * and the hole intro voices (yardage and par announcement).
 *
 * A hole that is byte-for-byte one of the original holes keeps that hole's behaviour wherever it is
 * placed. Any other hole gets the wind position by the map-height rule (windAltForHeight) and no
 * distance-marker special case, unless the slot says otherwise (SlotHardcoded). The yardage
 * announcement also follows a hole that keeps an original hole's par, tee and pins; otherwise it is
 * the recorded line for the hole's yardage when one exists, else silent. Nothing is patched
 * when the result equals the original ROM.
 */
import type { P1Image } from '../rom/p1';
import type { FreeSpaceAllocator } from '../rom/alloc';
import type { Hole as CoreHole } from '../course/types';
import { readCourse } from '../course/directory';
import { serializeHole } from '../course/hole';
import { hardcoded as hc } from '../patches';
import { readYardage } from '../identity/names';
import { fairwayYardage } from '../identity/yardage';

/** Per-slot opt-ins for the hard-coded hole behaviour. Hole numbers 1..18. Omitted: follow the holes. */
export interface SlotHardcoded {
  /** Holes that draw the wind indicator at its alternative position (top-left of the usual spot). */
  windAlt?: number[];
  /** Holes that run the special distance-marker setup of the original USA 12 / Australia 3. */
  distanceSpecial?: number[];
  /** Yardage per hole used to pick a recorded yardage announcement (default: fairwayYardage, as shown on the intro board). */
  yardages?: (number | undefined)[];
}

export interface HardcodedAssignment { slot: number; holes: CoreHole[]; hardcoded?: SlotHardcoded }
export interface HardcodedIssue { level: 'error' | 'warning'; slot?: number; hole?: number; code: string; message: string }

/** The original (course, hole) a hole is identical to, if any. */
export type OriginMatcher = (h: CoreHole) => { course: number; hole: number } | undefined;

const keyOf = (h: CoreHole) => { const b = serializeHole(h, 0x200000); let s = ''; for (const x of b) s += String.fromCharCode(x); return s; };

export function originalHoleMatcher(base: P1Image): OriginMatcher {
  const m = new Map<string, { course: number; hole: number }>();
  for (let c = 0; c < 4; c++) readCourse(base, c).holes.forEach((h, i) => { const k = keyOf(h); if (!m.has(k)) m.set(k, { course: c, hole: i + 1 }); });
  return h => m.get(keyOf(h));
}

/** Holes with the same par, tee and pin positions as an original hole share its playing line (and yardage). */
const lineOf = (h: CoreHole) => { const t = h.objects.find(o => o.type === 7); return t ? [h.par, t.x, t.y, ...h.pins.flatMap(p => [p.x, p.y])].join(',') : undefined; };
export function originalLineMatcher(base: P1Image): OriginMatcher {
  const m = new Map<string, { course: number; hole: number }>();
  for (let c = 0; c < 4; c++) readCourse(base, c).holes.forEach((h, i) => { const k = lineOf(h); if (k && !m.has(k)) m.set(k, { course: c, hole: i + 1 }); });
  return h => { const k = lineOf(h); return k ? m.get(k) : undefined; };
}

export function applyHardcoded(base: P1Image, image: P1Image, assignments: HardcodedAssignment[], pool: FreeSpaceAllocator, match: OriginMatcher = originalHoleMatcher(base), line: OriginMatcher = originalLineMatcher(base)):
  { issues: HardcodedIssue[]; patches: string[] } {
  const issues: HardcodedIssue[] = [];
  const patches: string[] = [];
  const orig = hc.originalHoleFlags(base);
  const flags = orig.slice();
  // voices: par word per par and yardage word per recorded yardage, from the original rows
  const parWord = new Map<number, number>(), yardWord = new Map<number, number>();
  for (let c = 0; c < 4; c++) readCourse(base, c).holes.forEach((h, i) => {
    const v = hc.readIntroVoice(base, c, i + 1);
    if (!parWord.has(h.par)) parWord.set(h.par, v.par);
    const y = parseInt(readYardage(base, c, i + 1).trim(), 10);
    if (Number.isFinite(y) && !yardWord.has(y)) yardWord.set(y, v.yardage);
  });
  let silent = false;
  for (const a of assignments) {
    const o = a.hardcoded;
    const bad = (l?: number[]) => l?.some(n => !Number.isInteger(n) || n < 1 || n > 18);
    if (bad(o?.windAlt) || bad(o?.distanceSpecial)) { issues.push({ level: 'error', slot: a.slot, code: 'hardcoded-hole', message: 'slot ' + a.slot + ': hole numbers for the hard-coded hole behaviour must be 1..18' }); continue; }
    for (let n = 0; n < 32; n++) flags[hc.flagIndex(a.slot, n)] = 0;
    a.holes.forEach((h, i) => {
      const n = i + 1, src = match(h);
      let f = src ? orig[hc.flagIndex(src.course, src.hole)]! : (hc.windAltForHeight(h.height) ? hc.HOLE_FLAG_WIND_ALT : 0);
      if (o?.windAlt) f = (f & ~hc.HOLE_FLAG_WIND_ALT) | (o.windAlt.includes(n) ? hc.HOLE_FLAG_WIND_ALT : 0);
      if (o?.distanceSpecial) f = (f & ~hc.HOLE_FLAG_DISTANCE) | (o.distanceSpecial.includes(n) ? hc.HOLE_FLAG_DISTANCE : 0);
      flags[hc.flagIndex(a.slot, n)] = f;
      // intro voices: the hole-number word stays (it belongs to the position)
      const mine = hc.readIntroVoice(base, a.slot, n);
      if (src) { const sv = hc.readIntroVoice(base, src.course, src.hole); hc.writeIntroVoice(image, a.slot, n, { hole: mine.hole, yardage: sv.yardage, par: sv.par }); return; }
      const same = o?.yardages?.[i] === undefined ? line(h) : undefined;
      const y = Math.round(o?.yardages?.[i] ?? fairwayYardage(base, h));
      const yw = same ? hc.readIntroVoice(base, same.course, same.hole).yardage : (yardWord.get(y) ?? 0), pw = parWord.get(h.par) ?? 0;
      if (!yw || !pw) silent = true;
      hc.writeIntroVoice(image, a.slot, n, { hole: mine.hole, yardage: yw, par: pw });
    });
  }
  if (issues.some(i => i.level === 'error')) return { issues, patches };

  if (flags.some((x, i) => x !== orig[i])) {
    try { hc.checkHoleFlagSites(base); } catch (e) { issues.push({ level: 'error', code: 'hardcoded-site', message: (e as Error).message }); return { issues, patches }; }
    const size = hc.holeFlagsCodeSize();
    const addr = pool.tryAlloc(size, 2, 'hole flags patch');
    if (addr === undefined) { issues.push({ level: 'error', code: 'hardcoded-space', message: 'no free ROM space for the hole flags patch (' + size + ' bytes)' }); return { issues, patches }; }
    const code = hc.buildHoleFlagsCode(addr, flags);
    image.write(addr, code.bytes);
    for (const s of code.sites) image.write(s.addr, s.bytes);
    patches.push('hole flags table + routines at 0x' + addr.toString(16) + '; sites ' + code.sites.map(s => '0x' + s.addr.toString(16)).join(', '));
  }
  if (silent) {
    try { hc.checkIntroVoiceSites(base); } catch (e) { issues.push({ level: 'error', code: 'hardcoded-site', message: (e as Error).message }); return { issues, patches }; }
    const addr = pool.tryAlloc(12, 2, 'intro voice hook');
    if (addr === undefined) { issues.push({ level: 'error', code: 'hardcoded-space', message: 'no free ROM space for the intro voice hook' }); return { issues, patches }; }
    const code = hc.buildSilentVoiceHook(addr);
    image.write(addr, code.bytes);
    for (const s of code.sites) image.write(s.addr, s.bytes);
    patches.push('silent intro voice hook at 0x' + addr.toString(16));
  }
  return { issues, patches };
}

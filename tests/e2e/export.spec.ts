/**
 * Auto-tiling in the editor and the ROM export (A13). Needs the real ROM (NTM_ROM).
 * Screenshots go to local/a13. Optionally boots the exported zip in MAME (headless, muted)
 * when NTM_E2E_MAME=1.
 */
import { test, expect, type Page } from '@playwright/test';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { unzipSync } from 'fflate';
import { openEditor, haveRom, ROM, importHole } from './helpers';
import { P1Image } from '../../src/core/rom/p1';
import { readAllCourses, readCourse } from '../../src/core/course/directory';
import { FIXED_FILL_RANGES } from '../../src/core/export/fill-ranges';
import { RomSet } from '../../src/core/rom/romset';
import { applyIdentity } from '../../src/core/identity';
import { buildExport, toAssignments } from '../../src/ui/export-build';
import { planExport } from '../../src/core/export';
import { INTRO_VOICES, INTRO_PLAY_SITES, HOLE_PICTURE_DX } from '../../src/core/patches/hardcoded';
import { buildExport as pipelineBuild } from '../../src/core/pipeline';
import type { Course } from '../../src/core/model/course';
import {
  COURSE_OBSTACLE_TYPE_TABLE, HOLE_BAND_TABLE, HOLE_BAND_CAPACITY, CONTEST_HOLES, CLIFF_TABLE, CLIFF_CAPACITY,
  WATERFALL_TABLE, WATERFALL_CAPACITY, DEMO_TEES, DEMO_ROUNDS, DEMO_COUNT,
} from '../../src/core/course/special';

/** P1 bytes the per-course special tables may touch (exact sizes from src/core/course/special.ts). */
const SPECIAL_TABLE_RANGES: [number, number][] = [
  [COURSE_OBSTACLE_TYPE_TABLE, COURSE_OBSTACLE_TYPE_TABLE + 4 * 2],            // 4 words
  [HOLE_BAND_TABLE, HOLE_BAND_TABLE + HOLE_BAND_CAPACITY * 8 + 4],            // records + terminator
  [CONTEST_HOLES, CONTEST_HOLES + 4 * 4],                                     // 4 bytes per course
  [CLIFF_TABLE, CLIFF_TABLE + CLIFF_CAPACITY * 10 + 2],                       // records + terminator
  [WATERFALL_TABLE, WATERFALL_TABLE + 2 * WATERFALL_CAPACITY + 2],            // words + terminator
  [DEMO_TEES, DEMO_TEES + 4 * DEMO_COUNT], [DEMO_ROUNDS, DEMO_ROUNDS + 4 * DEMO_COUNT],
];

/**
 * P1 addresses the names/artwork writer touches for these slots, padded: the union of identity runs on
 * the original set with the holes of each of the four courses (in-place pictures depend on the holes).
 */
async function identitySites(slots: { slot: number; shortName: string; label: string }[]): Promise<[number, number][]> {
  const rom = await RomSet.fromZip(new Uint8Array(readFileSync(ROM)));
  const before = rom.originalP1();
  const touched = new Uint8Array(0x200000);
  for (let src = 0; src < 4; src++) {
    rom.reset();
    const holes = readCourse(before, src).holes;
    for (const s of slots) applyIdentity(rom, s.slot, { shortName: s.shortName, label: s.label, holes });
    const after = rom.p1();
    for (let i = 0; i < 0x200000; i++) if (before.bytes[i] !== after.bytes[i]) touched[i] = 1;
  }
  rom.reset();
  const out: [number, number][] = [];
  for (let i = 0; i < 0x200000; i++) if (touched[i]) {
    const last = out[out.length - 1];
    if (last && i - 4 <= last[1]) last[1] = i + 5; else out.push([i - 4, i + 5]);
  }
  return out;
}

test.skip(!haveRom, 'no ROM');
const SHOTS = 'local/a13';
mkdirSync(SHOTS, { recursive: true });
const shot = (p: Page, n: string) => p.screenshot({ path: SHOTS + '/' + n + '.png' });

async function waitAutotile(page: Page) {
  await expect.poll(() => page.evaluate('window.__ntm.autotileReady'), { timeout: 60_000 }).toBe(true);
  await page.waitForTimeout(500);
}

test('fairway painted onto rough gets edge pieces (auto-tiling)', async ({ page }) => {
  await openEditor(page);
  await waitAutotile(page);
  // a new course starts from the starter layout: rough at x 4..10 of a 32-wide hole
  await page.locator('button.swatch', { hasText: /^Rough$/ }).first().click();
  await page.locator('button.swatch', { hasText: /^Fairway$/ }).first().click();
  await page.keyboard.press('b');
  for (let i = 0; i < 4; i++) await page.keyboard.press(']'); // brush 5
  const pts = await page.evaluate('[window.__ntm.cellToClient(6, 60), window.__ntm.cellToClient(7, 66)]') as { x: number; y: number }[];
  await page.mouse.move(pts[0]!.x, pts[0]!.y);
  await page.mouse.down();
  await page.mouse.move(pts[1]!.x, pts[1]!.y, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const info = await page.evaluate(`(() => {
    const s = window.__ntm; const h = s.course.holes[s.holeIndex];
    const fw = s.brush.terrainWord; const words = new Map();
    for (let y = 55; y < 72; y++) for (let x = 3; x < 12; x++) { const w = h.terrain[y * h.width + x]; words.set(w, (words.get(w) || 0) + 1); }
    return { fw, distinct: words.size, other: [...words.keys()].filter(w => w !== fw).length, undo: s.current.undo.length };
  })()`) as { fw: number; distinct: number; other: number; undo: number };
  expect(info.distinct).toBeGreaterThan(3);
  expect(info.other).toBeGreaterThan(2);
  // one stroke = one undo step
  await page.keyboard.press('Control+z');
  const after = await page.evaluate('window.__ntm.current.undo.length') as number;
  expect(after).toBe(info.undo - 1);
  await page.keyboard.press('Control+y');
  // zoom to the painted area and look
  for (let i = 0; i < 3; i++) { await page.mouse.move(pts[0]!.x, pts[0]!.y); await page.mouse.wheel(0, -300); await page.waitForTimeout(60); }
  await shot(page, 'autotile-fairway-on-rough');
  // slope brush and style picker exist
  await page.keyboard.press('k');
  await expect(page.locator('.slope-opts')).toBeVisible();
  await shot(page, 'slope-tool');
});

test('export two custom courses into USA and Australia slots', async ({ page }) => {
  test.setTimeout(240_000);
  await openEditor(page);
  await waitAutotile(page);
  await shot(page, 'new-course-starter');
  // course 1: starter holes + Japan hole 3 imported into hole 1
  await importHole(page, /Japan — hole 3 /);
  // every hole keeps its slot's own scenery here, so no theme patch is needed (themes: tests/e2e/a17.spec.ts)
  await page.evaluate("(() => { const s = window.__ntm; s.course.meta.name = 'E2E One'; s.course.meta.shortName = 'E2E ONE'; s.course.meta.label = 'TESTLAND'; s.course.holes.forEach(h => { h.theme = 'game:theme/usa'; }); })()");
  // course 2: a second tab with starter holes
  await page.getByRole('button', { name: 'New course tab' }).click();
  await page.waitForTimeout(300);
  await page.evaluate("(() => { const s = window.__ntm; s.course.meta.name = 'E2E Two'; s.course.meta.shortName = 'E2E TWO'; s.course.meta.label = 'OTHERLAND'; s.course.holes.forEach(h => { h.theme = 'game:theme/australia'; }); })()");
  const problems = await page.locator('.issues-btn').textContent();
  // the same two courses, for a reference build in Node (same code as the export worker)
  const plain = await page.evaluate("window.__ntm.courses.map(oc => JSON.stringify(oc.course, (k, v) => v instanceof Uint16Array ? { u16: Array.from(v) } : v))") as string[];
  const editorCourses: Course[] = plain.map(s => JSON.parse(s, (k, v) => v && typeof v === 'object' && Array.isArray(v.u16) ? Uint16Array.from(v.u16) : v));
  await shot(page, 'problems-grouped');
  await page.getByRole('button', { name: 'Export ROM…' }).click();
  const dlg = page.locator('dialog.export');
  await expect(dlg).toBeVisible();
  await dlg.getByLabel('Course for the USA slot').selectOption({ label: 'E2E One (open tab 1)' });
  await dlg.getByLabel('Course for the Australia slot').selectOption({ label: 'E2E Two (open tab 2)' });
  await page.waitForTimeout(500);
  await shot(page, 'export-dialog');
  await expect(dlg.getByRole('button', { name: 'Build ROM set' })).toBeEnabled({ timeout: 20_000 });
  await dlg.getByRole('button', { name: 'Build ROM set' }).click();
  await expect(dlg.getByText('Your ROM set is ready')).toBeVisible({ timeout: 180_000 });
  await shot(page, 'export-ready');
  const dl = page.waitForEvent('download');
  await dlg.getByRole('button', { name: /turfmast\.zip/ }).click();
  const file = await (await dl).path();
  const out = new Uint8Array(readFileSync(file));
  writeFileSync(SHOTS + '/exported-turfmast.zip', out);
  // compare with the original set
  const orig = unzipSync(new Uint8Array(readFileSync(ROM)));
  const exp = unzipSync(out);
  const ref = await buildExport(await RomSet.fromZip(new Uint8Array(readFileSync(ROM))), [{ slot: 0, course: editorCourses[0]! }, { slot: 3, course: editorCourses[1]! }]);
  expect(ref.ok).toBe(true);
  const refFiles = unzipSync(ref.zip);
  for (const name of Object.keys(orig)) expect(Buffer.from(exp[name]!).equals(Buffer.from(refFiles[name]!)), name + ' same as the Node reference build').toBe(true);
  // code patches the planner reports (themes, trees, canopy, ...): their routines live in the pool, their sites are listed
  const patchSites = (ref.report?.patches ?? []).flatMap(p => [...p.matchAll(/0x([0-9a-f]+)/g)].map(m => parseInt(m[1]!, 16)));
  // names/artwork stage, replayed in Node: the picture frame records and palette choices it reports
  // the UI export is the core pipeline: the same build called directly gives the same P1
  const scratch = await RomSet.fromZip(new Uint8Array(readFileSync(ROM)));
  const choices = [{ slot: 0, course: editorCourses[0]! }, { slot: 3, course: editorCourses[1]! }];
  const direct = pipelineBuild(scratch, choices, [], { noZip: true });
  expect(direct.ok, direct.report.issues.map(i => i.message).join(' | ')).toBe(true);
  const planned = planExport(await RomSet.fromZip(new Uint8Array(readFileSync(ROM))), toAssignments(choices, scratch).assignments);
  const pictureRanges: [number, number][] = [];
  for (const rep of direct.report.identity) {
    for (const p of rep.pictures) pictureRanges.push([p.frame, p.frame + Math.max(p.bytes, 8)]);
    for (const p of rep.palettes) pictureRanges.push([p.addr, p.addr + 4]);
  }
  expect(Buffer.from(scratch.p1().bytes).equals(Buffer.from(P1Image.fromFile(refFiles['200-p1.p1']!).bytes)), 'direct pipeline build matches the UI build').toBe(true);
  expect(Object.keys(exp).sort()).toEqual(Object.keys(orig).sort());
  for (const name of Object.keys(orig)) {
    if (name === '200-p1.p1') continue;
    const same = Buffer.from(exp[name]!).equals(Buffer.from(orig[name]!));
    // generated course artwork goes into the sprite ROMs; everything else stays as it was
    if (name === '200-c1.c1' || name === '200-c2.c2') expect(same, name + ' gets the new artwork').toBe(false);
    else expect(same, name + ' unchanged').toBe(true);
  }
  const a = P1Image.fromFile(orig['200-p1.p1']!), b = P1Image.fromFile(exp['200-p1.p1']!);
  // allowed: replaced spans, fill, course tables of slots 0/3, the shared course/hole tables
  const courses = readAllCourses(a);
  const allowed: [number, number][] = [
    [courses[0]!.span.start, courses[0]!.span.end], [courses[3]!.span.start, courses[3]!.span.end],
    [courses[0]!.tableAddr, courses[0]!.tableAddr + 19 * 24], [courses[3]!.tableAddr, courses[3]!.tableAddr + 19 * 24],
    ...FIXED_FILL_RANGES.map(r => [r.start, r.end] as [number, number]),
    ...SPECIAL_TABLE_RANGES,
    [INTRO_VOICES, INTRO_VOICES + 72 * 3 * 2], ...INTRO_PLAY_SITES.map(a => [a, a + 6] as [number, number]),   // hole intro voices
    [HOLE_PICTURE_DX, HOLE_PICTURE_DX + 128 * 4],                                                              // hole-picture x offsets
    ...patchSites.map(a => [a, a + 64] as [number, number]),
    ...(ref.report?.pool.freeRanges ?? []).map(r => [r.start, r.end] as [number, number]),
    ...pictureRanges,
    ...await identitySites([{ slot: 0, shortName: 'E2E ONE', label: 'TESTLAND' }, { slot: 3, shortName: 'E2E TWO', label: 'OTHERLAND' }]),
  ];
  let diffs = 0, outside = 0; const firstOutside: string[] = [];
  for (let i = 0; i < 0x100000; i++) if (a.bytes[i] !== b.bytes[i]) {
    diffs++;
    if (!allowed.some(([s, e]) => i >= s && i < e)) { outside++; if (firstOutside.length < 60 && !firstOutside.includes('0x' + (i - 1).toString(16))) firstOutside.push('0x' + i.toString(16)); }
  }
  for (let i = 0x100000; i < 0x200000; i++) if (a.bytes[i] !== b.bytes[i] && !allowed.some(([s, e]) => i >= s && i < e)) { outside++; if (firstOutside.length < 8) firstOutside.push('banked+' + (i - 0x100000).toString(16)); }
  // which stage wrote them (planner image vs names/artwork)
  const plannerOutside = firstOutside.filter(s => s.startsWith('0x') && planned.image.bytes[parseInt(s, 16)] !== a.bytes[parseInt(s, 16)]);
  if (outside) console.log('outside diffs from the planner stage: ' + plannerOutside.join(', '));
  expect(diffs).toBeGreaterThan(1000);
  expect(outside, 'P1 changes outside expected areas: ' + firstOutside.join(', ') + ' | patches: ' + (ref.report?.patches ?? []).join(' / ')).toBe(0);
  // the USA slot's hole 1 is Japan's hole 3; Germany/Japan slots are unchanged
  const ja3 = readCourse(a, 2).holes[2]!, usa1 = readCourse(b, 0).holes[0]!;
  expect(usa1.width).toBe(ja3.width); expect(Buffer.from(usa1.map.buffer).equals(Buffer.from(ja3.map.buffer))).toBe(true);
  for (const s of [1, 2]) expect(readCourse(b, s).span).toEqual(readCourse(a, s).span);
  expect(problems).toBeTruthy();

  if (process.env.NTM_E2E_MAME === '1' && existsSync('tools/mame/run.sh')) {
    const script = SHOTS + '/boot_usa.ntmh';
    writeFileSync(script, 'INCLUDE ' + process.cwd() + '/tools/mame/scripts/lib_start_1p.ntmh\nGOTO 1\nSELECTCOURSE 0\nWAITL 0x100160 0xEBB2 2400\nWAIT 120\nSNAP tee\nTAPS A 20\nWAIT 600\nSNAP after\nEXIT ok\n');
    let code = 0;
    try { execFileSync('tools/mame/run.sh', ['--zip', SHOTS + '/exported-turfmast.zip', '--out', SHOTS + '/mame', script], { stdio: 'pipe', timeout: 180_000 }); }
    catch (e) { code = (e as { status?: number }).status ?? 1; }
    expect(code, readFileSync(SHOTS + '/mame/status.txt', 'utf8')).toBe(0);
  }
});

import { buildExport, courseSlotTheme, sceneryCourseFor, themeCourse, collectAssets } from '../src/core/pipeline';
import { emptyCourse, type Course } from '../src/core/model/course';
import type { RomSet } from '../src/core/rom/romset';

function course(themes: string[]): Course {
  const c = emptyCourse('2026-12-23T00:00:00.000Z');
  c.holes = themes.map((t, i) => ({ number: i + 1, name: '', notes: '', par: 4, width: 8, height: 8, theme: t, terrain: new Uint16Array(64), objects: [], tee: { x: 0, y: 0 }, pins: [], mounds: [], wind: { enabled: true } }));
  return c;
}
const fakeRom = { reset() {}, originalP1() { return undefined; }, changedFiles() { return []; } } as unknown as RomSet;

describe('pipeline helpers', () => {
  it('maps theme refs', () => {
    expect(themeCourse('game:theme/japan')).toBe(2);
    expect(themeCourse('game:theme/mars')).toBeUndefined();
    expect(themeCourse('user:x')).toBeUndefined();
  });
  it('derives a slot theme only where it differs from the slot', () => {
    expect(courseSlotTheme(course(Array(18).fill('game:theme/usa')), 0)).toBeUndefined();
    expect(courseSlotTheme(course(Array(18).fill('game:theme/japan')), 0)).toEqual({ visual: 2 });
    const mixed = course(Array.from({ length: 18 }, (_, i) => 'game:theme/' + ['usa', 'germany'][i % 2]));
    mixed.themes = { music: 'holes', voice: 3 };
    const t = courseSlotTheme(mixed, 0)!;
    expect(t.visual).toEqual(Array.from({ length: 18 }, (_, i) => i % 2));
    expect(t.music).toEqual(t.visual);
    expect(t.voice).toBe(3);
  });
  it('picks the dominant scenery course', () => {
    const c = course([...Array(10).fill('game:theme/australia'), ...Array(8).fill('game:theme/usa')]);
    expect(sceneryCourseFor(c, 0)).toBe(3);
    expect(sceneryCourseFor(c, 3)).toBeUndefined();
  });
  it('collects supplied assets by ref', () => {
    const a = { id: 'x1', name: 'x', author: '', licence: 'CC0-1.0', kind: 'object', behaviour: { kind: 'decoration', gameType: 10 }, anchor: { x: 0, y: 0 }, frames: [] } as never;
    expect([...collectAssets([], [a]).keys()]).toEqual(['user:x1']);
    expect([...collectAssets([], new Map([['pack:y', a]])).keys()]).toEqual(['pack:y']);
  });
  it('refuses empty, duplicate-slot and duplicate-course exports before touching the ROM', () => {
    expect(buildExport(fakeRom, []).report.issues[0]!.code).toBe('nothing');
    const c = course([]);
    const r = buildExport(fakeRom, [{ slot: 1, course: c }, { slot: 1, course: c }]);
    expect(r.ok).toBe(false);
    expect(r.report.issues.map(i => i.code)).toEqual(['slot-twice', 'course-twice']);
    expect(r.zip.length).toBe(0);
  });
});

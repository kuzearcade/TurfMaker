import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { emptyCourse } from '../src/core/model/course';
import { courseToXml, courseFromXml, CourseXmlError } from '../src/core/xml/course-xml';
import { courseSetToXml, courseSetFromXml, isCourseSetXml, type CourseSet } from '../src/core/xml/set-xml';
import { assetFromXml } from '../src/core/xml/asset-xml';
import { encodeMusic, isMusicAsset } from '../src/core/music/model';
import { assetHash } from '../src/core/library/hash';
import { Store } from '../src/ui/store';
import { openSetTabs, suggestSlots } from '../src/ui/course-sets';
import { courseAssetRefs, embeddedAssetMap } from '../src/ui/custom-assets';

const NOW = '2026-12-24T00:00:00.000Z';
function course(name: string, embeds: [string, string, string][] = []) {
  const c = emptyCourse(NOW); c.meta.name = name; c.holes[0]!.name = name + ' <1> & "x"';
  c.embeddedAssets = embeds.map(([id, hash, xml]) => ({ id, sha256: hash.repeat(64), xml }));
  return c;
}
const set = (): CourseSet => ({ name: 'Two & <more>', author: 'Me', licence: 'CC0-1.0', description: 'line1\nline2', courses: [
  { slot: 0, course: course('A', [['tree', 'a', '<asset id="tree">SHARED</asset>'], ['rock', 'b', '<asset>ROCK-A</asset>']]) },
  { slot: 2, course: course('B', [['tree', 'a', '<asset id="tree">SHARED</asset>'], ['rock', 'c', '<asset>ROCK-B</asset>']]) }] });

describe('course set XML', () => {
  it('round-trips byte for byte and keeps slots and every course', () => {
    const s = set(), x = courseSetToXml(s), back = courseSetFromXml(x);
    expect(courseSetToXml(back)).toBe(x);
    expect([back.name, back.author, back.licence, back.description]).toEqual([s.name, s.author, s.licence, s.description]);
    expect(back.courses.map(e => e.slot)).toEqual([0, 2]);
    back.courses.forEach((e, i) => expect(courseToXml(e.course)).toBe(courseToXml(s.courses[i]!.course)));
  });
  it('stores an asset used by several courses once; same id with other content stays separate', () => {
    const x = courseSetToXml(set());
    expect(x.split('SHARED').length).toBe(2);
    expect(x).toContain('ROCK-A'); expect(x).toContain('ROCK-B');
  });
  it('tells sets and courses apart', () => {
    const x = courseSetToXml(set());
    expect(isCourseSetXml(x)).toBe(true); expect(isCourseSetXml('<!-- hi -->\n' + x.split('\n').slice(1).join('\n'))).toBe(true);
    expect(isCourseSetXml(courseToXml(course('<courseSet >')))).toBe(false);
    expect(() => courseFromXml(x)).toThrow(CourseXmlError);
  });
  it('refuses broken sets with a readable message', () => {
    const x = courseSetToXml(set());
    expect(() => courseSetFromXml(x.replace('slot="2"', 'slot="0"'))).toThrow(/one course for each/);
    expect(() => courseSetFromXml(x.replace('slot="2"', 'slot="4"'))).toThrow(/bad number slot/);
    expect(() => courseSetFromXml(x.replace(/<sharedAssets>[\s\S]*<\/sharedAssets>/, ''))).toThrow(/course 1 of the set: the shared asset "tree"/);
    expect(() => courseSetFromXml(x.replace(/<entry[\s\S]*<\/entry>/, ''))).toThrow(/at least one/);
    expect(() => courseSetFromXml(x.replace('formatVersion="1"', 'formatVersion="9"'))).toThrow(/newer/);
    expect(() => courseSetFromXml(x.replace('<courseSet', '<!DOCTYPE x><courseSet'))).toThrow(/DOCTYPE/);
    expect(() => courseSetToXml({ ...set(), courses: [] })).toThrow(/at least one/);
  });
});

describe('course sets in the editor', () => {
  it('opens every course as a tab, replaces an untouched new course and starts at the first', () => {
    const st = new Store(); st.newCourse();
    const opened = openSetTabs(st, set());
    expect(st.courses.map(c => c.course.meta.name)).toEqual(['A', 'B']);
    expect(st.current).toBe(opened[0]);
    expect(opened.map(o => [o.set!.slot, o.course.meta.preferredSlot])).toEqual([[0, 0], [2, 2]]);
    expect(opened[0]!.set!.id).toBe(opened[1]!.set!.id);
  });
  it('keeps other open courses', () => {
    const st = new Store(); st.open(course('Mine'));
    openSetTabs(st, set());
    expect(st.courses.map(c => c.course.meta.name)).toEqual(['Mine', 'A', 'B']); expect(st.current!.course.meta.name).toBe('A');
  });
  it('suggests slots: the open set, or preferred slots first and free ones after', () => {
    const st = new Store(); st.open(course('Mine')); openSetTabs(st, set());
    const names = (l: ReturnType<typeof suggestSlots>) => l.map(o => o?.course.meta.name ?? null);
    expect(names(suggestSlots(st.courses, st.current))).toEqual(['A', null, 'B', null]);
    expect(names(suggestSlots(st.courses, st.courses[0]))).toEqual(['A', 'Mine', 'B', null]);
    const blank = new Store(); blank.newCourse();
    expect(names(suggestSlots(blank.courses, blank.current))).toEqual([null, null, null, null]);
  });
});

describe('course sets that ship with the editor', () => {
  const root = new URL('../courses/', import.meta.url).pathname;
  const dirs = readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
  it('has the Christmas set', () => expect(dirs).toContain('christmas'));
  for (const dir of dirs) it(dir + ': complete, self-contained and equal to its single course files', async () => {
    const files = readdirSync(root + dir).sort(), setFile = files.filter(f => f.endsWith('.ntmset.xml')), singles = files.filter(f => f.endsWith('.ntmcourse.xml'));
    expect(setFile.length).toBe(1); expect(files.length).toBe(singles.length + 1);
    const text = readFileSync(root + dir + '/' + setFile[0], 'utf8'), s = courseSetFromXml(text);
    expect(courseSetToXml(s)).toBe(text);
    expect(s.courses.map(e => courseToXml(e.course))).toEqual(singles.map(f => readFileSync(root + dir + '/' + f, 'utf8')));
    for (const { slot, course: c } of s.courses) {
      expect(c.meta.preferredSlot).toBe(slot);
      for (const ref of courseAssetRefs(c)) expect(embeddedAssetMap(c).has(ref), c.meta.name + ' ' + ref).toBe(true);
      for (const e of c.embeddedAssets) { const a = assetFromXml(e.xml); expect(await assetHash(a), e.id).toBe(e.sha256); expect(a.licence, e.id).toBe('CC0-1.0'); }
    }
  });
});

describe('the ready-made Christmas set', () => {
  it('has a song of its own for each course, embedded and playable', () => {
    const s = courseSetFromXml(readFileSync('courses/christmas/christmas.ntmset.xml', 'utf8'));
    const songs = s.courses.map(({ course: c }) => { const a = embeddedAssetMap(c).get(c.themes!.song!); return isMusicAsset(a) ? [a.id, encodeMusic(a).song.entries.length > 2] : undefined; });
    expect(songs).toEqual([['jingle-bells', true], ['deck-the-halls', true], ['go-tell-it', true], ['merry-christmas', true]]);
  });
});

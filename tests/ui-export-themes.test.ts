import { emptyCourse } from '../src/core/model/course';
import { courseSlotTheme, themeCourse } from '../src/ui/export-integration';

describe('course -> slot theme', () => {
  it('parses theme refs', () => {
    expect(themeCourse('game:theme/japan')).toBe(2);
    expect(themeCourse('game:theme/mars')).toBeUndefined();
  });
  it('nothing when every hole uses the slot theme', () => {
    const c = emptyCourse(); c.holes.forEach(h => { h.theme = 'game:theme/germany'; });
    expect(courseSlotTheme(c, 1)).toBeUndefined();
    expect(courseSlotTheme(c, 0)).toEqual({ visual: 1 });
  });
  it('per-hole visual and music', () => {
    const c = emptyCourse(); c.holes.forEach((h, i) => { h.theme = i % 2 ? 'game:theme/australia' : 'game:theme/japan'; });
    c.themes = { music: 'holes', voice: 0, clubhouse: 3 };
    const t = courseSlotTheme(c, 0)!;
    expect(t.visual).toEqual(c.holes.map((_, i) => (i % 2 ? 3 : 2)));
    expect(t.music).toEqual(t.visual);
    expect(t.voice).toBeUndefined();     // same as slot 0
    expect(t.clubhouse).toBe(3);
    c.themes = { music: 'custom' }; c.holes[4]!.music = 1;
    expect((courseSlotTheme(c, 0)!.music as number[])[4]).toBe(1);
    c.themes = { music: 1 };
    expect(courseSlotTheme(c, 0)!.music).toBe(1);
  });
});

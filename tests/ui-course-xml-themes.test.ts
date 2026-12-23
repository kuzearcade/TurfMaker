import { emptyCourse } from '../src/core/model/course';
import { courseToXml, courseFromXml, CourseXmlError } from '../src/core/xml/course-xml';

describe('course XML: themes, titles, yardage, artwork dither', () => {
  it('round-trips the optional fields', () => {
    const c = emptyCourse('2026-12-23T00:00:00.000Z');
    c.meta.strokeTitle = 'PINE OPEN'; c.meta.matchTitle = 'PINE MATCH PLAY';
    c.themes = { music: 'custom', voice: 2, clubhouse: 1, scorecard: 3 };
    c.artwork.dither = 'none'; c.artwork.cameraAngle = -3;
    c.holes[0]!.music = 3; c.holes[0]!.yardage = 412; c.holes[5]!.theme = 'game:theme/japan';
    const x = courseToXml(c);
    expect(x).toContain('<themes music="custom" voice="japan" clubhouse="germany" scorecard="australia"/>');
    const d = courseFromXml(x);
    expect(courseToXml(d)).toBe(x);
    expect(d.themes).toEqual(c.themes);
    expect(d.holes[0]!.music).toBe(3); expect(d.holes[0]!.yardage).toBe(412);
    expect(d.meta.strokeTitle).toBe('PINE OPEN'); expect(d.artwork.dither).toBe('none'); expect(d.artwork.cameraAngle).toBe(-3);
  });
  it('omits everything when unset (old files unchanged)', () => {
    const x = courseToXml(emptyCourse('2026-12-23T00:00:00.000Z'));
    expect(x).not.toMatch(/<themes|yardage=|music=|strokeTitle|dither=/);
    expect(courseFromXml(x).themes).toBeUndefined();
  });
  it('music can be one course or follow the holes', () => {
    const c = emptyCourse('2026-12-23T00:00:00.000Z');
    c.themes = { music: 0 }; expect(courseFromXml(courseToXml(c)).themes).toEqual({ music: 0 });
    c.themes = { music: 'holes' }; expect(courseFromXml(courseToXml(c)).themes).toEqual({ music: 'holes' });
  });
  it('rejects unknown courses and bad yardage', () => {
    const c = emptyCourse('2026-12-23T00:00:00.000Z'); c.themes = { voice: 1 };
    expect(() => courseFromXml(courseToXml(c).replace('voice="germany"', 'voice="mars"'))).toThrow(CourseXmlError);
    c.holes[0]!.yardage = 100;
    expect(() => courseFromXml(courseToXml(c).replace('yardage="100"', 'yardage="5000"'))).toThrow(CourseXmlError);
  });
});

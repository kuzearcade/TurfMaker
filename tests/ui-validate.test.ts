import { emptyCourse } from '../src/core/model/course';
import { validateCourse } from '../src/ui/validate';
import { checkName, normaliseName } from '../src/ui/names';
import { distanceYards, YARDS_PER_CELL } from '../src/ui/units';

describe('names', () => {
  it('normalises and checks', () => {
    expect(normaliseName('pine valley!', 'shortName')).toBe('PINE VALLEY');
    expect(normaliseName('pine valley!', 'label')).toBe('PINE VALLEY!');
    expect(checkName('PINE VALLEY!', 'label').ok).toBe(true);
    expect(checkName('PINE VALLEY!', 'shortName').ok).toBe(false);
    expect(checkName('PINE', 'shortName').ok).toBe(true);
    expect(checkName('PINE VALLEY', 'shortName').ok).toBe(false);
    expect(checkName('', 'label').ok).toBe(false);
    expect(checkName('a', 'label').ok).toBe(false);
    expect(checkName("ST.ANDYS", 'shortName').ok).toBe(true);
    expect(checkName("ST.ANDY'S", 'shortName').ok).toBe(false); // 9 > 8-character ROM field
  });
});

describe('units', () => {
  it('converts map units to yards', () => {
    expect(distanceYards(0, 0, 0, 400)).toBe(100);
    expect(YARDS_PER_CELL).toBe(4);
  });
});

describe('course checks', () => {
  it('flags missing tee and pin, then passes once placed', () => {
    const c = emptyCourse();
    let issues = validateCourse(c);
    expect(issues.some(i => i.hole === 1 && /tee/.test(i.message))).toBe(true);
    expect(issues.some(i => i.hole === 1 && /pin/.test(i.message))).toBe(true);
    for (const h of c.holes) { h.terrain.fill(1); h.tee = { x: 100, y: 1800 }; h.pins = [{ x: 200, y: 200 }]; }
    issues = validateCourse(c);
    expect(issues.filter(i => i.severity === 'error')).toEqual([]);
  });
  it('flags objects outside the map and too many pins', () => {
    const c = emptyCourse();
    const h = c.holes[2]!;
    h.objects.push({ asset: 'x', flags: 0, x: -5, y: 3 });
    h.pins = Array.from({ length: 9 }, () => ({ x: 40, y: 40 }));
    const issues = validateCourse(c).filter(i => i.hole === 3);
    expect(issues.some(i => /outside/.test(i.message))).toBe(true);
    expect(issues.some(i => /Too many pin/.test(i.message))).toBe(true);
  });
});

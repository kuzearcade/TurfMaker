import { linkedSet, readySets, setSlug } from '../src/ui/quick-rom';
describe('one-click ROM links', () => {
  it('finds a ready-made set by its link', () => {
    expect(linkedSet('#christmas')?.courses.length).toBe(4); expect(linkedSet('#Christmas')?.name).toBe('Christmas');
    expect(linkedSet('')).toBeUndefined(); expect(linkedSet('#dev-demo')).toBeUndefined();
  });
  it('gives every set a link of its own', () => { const s = readySets().map(x => setSlug(x.name)); expect(new Set(s).size).toBe(s.length); expect(s.every(Boolean)).toBe(true); });
});

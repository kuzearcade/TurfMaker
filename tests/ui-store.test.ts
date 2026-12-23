import { Store } from '../src/ui/store';
import { HolePatch, MetaPatch, TerrainBatch, CompositeCommand } from '../src/ui/commands';
import { emptyCourse } from '../src/core/model/course';

function setup() {
  const s = new Store();
  let t = 1000; s.now = () => t;
  s.open(emptyCourse('2026-01-01T00:00:00.000Z'));
  return { s, tick: (ms: number) => { t += ms; } };
}

describe('Store undo/redo', () => {
  it('undoes and redoes hole patches', () => {
    const { s, tick } = setup();
    const c = s.course!;
    s.exec(new HolePatch('par', 0, c, { par: 5 }));
    tick(5000);
    s.exec(new HolePatch('pins', 0, c, { pins: [{ x: 1, y: 2 }] }));
    expect(c.holes[0]!.par).toBe(5);
    expect(s.undo()).toBe('pins');
    expect(c.holes[0]!.pins).toEqual([]);
    expect(s.undo()).toBe('par');
    expect(c.holes[0]!.par).toBe(4);
    expect(s.redo()).toBe('par');
    expect(c.holes[0]!.par).toBe(5);
    expect(s.current!.dirty).toBe(true);
  });

  it('coalesces typing with the same merge key inside the window', () => {
    const { s, tick } = setup();
    const c = s.course!;
    s.exec(new HolePatch('name', 0, c, { name: 'A' }, 'name0'));
    tick(200);
    s.exec(new HolePatch('name', 0, c, { name: 'AB' }, 'name0'));
    tick(200);
    s.exec(new MetaPatch('meta', c, { meta: { shortName: 'X' } }, 'm'));
    expect(s.current!.undo.length).toBe(2);
    s.undo(); s.undo();
    expect(c.holes[0]!.name).toBe('Hole 1');
    expect(c.meta.shortName).toBe('NEW');
  });

  it('does not merge after the window', () => {
    const { s, tick } = setup();
    const c = s.course!;
    s.exec(new HolePatch('name', 0, c, { name: 'A' }, 'name0'));
    tick(5000);
    s.exec(new HolePatch('name', 0, c, { name: 'AB' }, 'name0'));
    expect(s.current!.undo.length).toBe(2);
  });

  it('records a brush stroke as one command', () => {
    const { s } = setup();
    const c = s.course!; const h = c.holes[0]!;
    const b = new TerrainBatch(0, h);
    b.set(0, 7); b.set(1, 7); b.set(0, 9); b.set(2, 0); // last is a no-op
    const cmd = b.finish('stroke')!;
    s.pushApplied(cmd);
    expect(Array.from(h.terrain.slice(0, 3))).toEqual([9, 7, 0]);
    s.undo();
    expect(Array.from(h.terrain.slice(0, 3))).toEqual([0, 0, 0]);
    s.redo();
    expect(Array.from(h.terrain.slice(0, 3))).toEqual([9, 7, 0]);
  });

  it('batch that ends where it started produces no command', () => {
    const { s } = setup();
    const h = s.course!.holes[0]!;
    const b = new TerrainBatch(0, h); b.set(5, 3); b.set(5, 0);
    expect(b.finish('x')).toBeNull();
  });

  it('composite undo reverts all parts', () => {
    const { s } = setup();
    const c = s.course!;
    s.exec(new CompositeCommand('both', [new HolePatch('a', 0, c, { par: 3 }), new HolePatch('b', 1, c, { par: 5 })]));
    s.undo();
    expect(c.holes[0]!.par).toBe(4); expect(c.holes[1]!.par).toBe(4);
  });

  it('manages tabs', () => {
    const { s } = setup();
    s.newCourse();
    expect(s.courses.length).toBe(2); expect(s.active).toBe(1);
    s.activate(0); expect(s.active).toBe(0);
    s.close(0); expect(s.courses.length).toBe(1); expect(s.active).toBe(0);
  });
});

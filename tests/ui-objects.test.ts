import { emptyCourse } from '../src/core/model/course';
import { HolePatch } from '../src/ui/commands';
import { isManagedObject, objectType, syncManagedRecords } from '../src/ui/objects';
import { hitTest } from '../src/ui/tools-core';

function course() {
  const c = emptyCourse('2026-01-01T00:00:00Z');
  const h = c.holes[0]!;
  h.objects = [
    { asset: 'game:usa/obj/3', type: 3, flags: 0, x: 0, y: 0 },
    { asset: 'game:usa/obj/7', type: 7, flags: 1, x: 100, y: 1800 },
    { asset: 'game:usa/obj/a', type: 0xa, flags: 0, x: 50, y: 900 },
    { asset: 'game:usa/obj/6', flags: 6, x: 10, y: 10 },
    { asset: 'game:usa/obj/6', flags: 6, x: 20, y: 20 },
  ];
  h.tee = { x: 100, y: 1800 }; h.mounds = [{ x: 10, y: 10 }, { x: 20, y: 20 }];
  return c;
}

describe('managed object records', () => {
  it('parses types from asset ids', () => {
    expect(objectType({ asset: 'game:japan/obj/c', flags: 0, x: 0, y: 0 })).toBe(0xc);
    expect(isManagedObject({ asset: 'game:usa/obj/6', flags: 0, x: 0, y: 0 })).toBe(true);
    expect(isManagedObject({ asset: 'user:x', flags: 0, x: 0, y: 0 })).toBe(false);
  });
  it('syncs tee and mound records, dropping surplus mounds', () => {
    const c = course();
    const out = syncManagedRecords(c.holes[0]!.objects, { x: 5, y: 6 }, [{ x: 7, y: 8 }]);
    expect(out.find(o => o.type === 7)).toMatchObject({ x: 5, y: 6 });
    expect(out.filter(o => objectType(o) === 6)).toEqual([{ asset: 'game:usa/obj/6', flags: 6, x: 7, y: 8 }]);
    expect(out.length).toBe(4);
  });
  it('HolePatch moving the tee moves its record, and undo restores both', () => {
    const c = course();
    const cmd = new HolePatch('Move tee', 0, c, { tee: { x: 300, y: 1500 } });
    cmd.apply(c);
    expect(c.holes[0]!.objects[1]).toMatchObject({ x: 300, y: 1500 });
    cmd.revert(c);
    expect(c.holes[0]!.objects[1]).toMatchObject({ x: 100, y: 1800 });
    expect(c.holes[0]!.tee).toEqual({ x: 100, y: 1800 });
  });
  it('hit testing ignores managed records', () => {
    const c = course(); const h = c.holes[0]!;
    h.tee = { x: 9999, y: 9999 }; h.mounds = [];
    expect(hitTest(h, 0, 0, 5)).toBeNull();          // flag record at 0,0 is not pickable
    expect(hitTest(h, 50, 900, 5)).toEqual({ kind: 'object', index: 2 });
  });
});

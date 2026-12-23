import { describe, it, expect } from 'vitest';
import { AssetLibrary, MemoryKV } from '../src/core/library';
import type { UserAsset } from '../src/core/model/asset';
import { emptyCourse } from '../src/core/model/course';
import { encodePng, bytesToBase64 } from '../src/core/customassets/png-encode';
import { createImage } from '../src/core/gfx/image';
import { customTerrainWord, CUSTOM_TERRAIN_KEY } from '../src/core/customassets/terrain';
import { courseToXml, courseFromXml } from '../src/core/xml/course-xml';
import { courseAssetRefs, embedUsedAssets, importEmbeddedAssets, ensureTextureSlot, embeddedAssetMap } from '../src/ui/custom-assets';

/** Original procedural test art. */
function png(w: number, h: number, r: number): string {
  const img = createImage(w, h);
  for (let i = 0; i < w * h; i++) { img.data[i * 4] = r; img.data[i * 4 + 1] = (i * 7) & 255; img.data[i * 4 + 2] = 60; img.data[i * 4 + 3] = 255; }
  return bytesToBase64(encodePng(img));
}
const obj = (id: string, r = 200): UserAsset => ({ id, name: 'Obj ' + id, author: 't', licence: 'CC0-1.0', kind: 'object', behaviour: { kind: 'obstacle', gameType: 4 },
  anchor: { x: 8, y: 15 }, dither: 'none', frames: [{ png: png(16, 16, r), durationFrames: 1 }] });
const tex = (id: string): UserAsset => ({ id, name: 'Tex ' + id, author: 't', licence: 'CC0-1.0', kind: 'terrain', behaviour: { kind: 'surface', surface: 0 },
  anchor: { x: 0, y: 0 }, dither: 'none', frames: [{ png: png(32, 32, 90), durationFrames: 1 }] });

function courseUsing(): ReturnType<typeof emptyCourse> {
  const c = emptyCourse();
  const h = c.holes[0]!;
  h.objects.push({ asset: 'user:rock', flags: 0, x: 40, y: 40 }, { asset: 'game:usa/obj/3', flags: 0, x: 80, y: 80 });
  h.extra = { ...(h.extra ?? {}), [CUSTOM_TERRAIN_KEY + '0']: 'user:stripes', [CUSTOM_TERRAIN_KEY + '1']: 'user:unused' };
  h.terrain[5] = customTerrainWord(0, 0, 1);
  return c;
}

describe('custom assets in courses', () => {
  it('lists the refs a course really uses', () => {
    expect([...courseAssetRefs(courseUsing())].sort()).toEqual(['user:rock', 'user:stripes']);
  });

  it('embeds used assets, survives XML, and restores them into a fresh library', async () => {
    const lib = await new AssetLibrary(new MemoryKV()).load();
    await lib.save(obj('rock')); await lib.save(tex('stripes')); await lib.save(obj('other'));
    const { course, missing } = await embedUsedAssets(courseUsing(), r => lib.resolve(r));
    expect(missing).toEqual([]);
    expect(course.embeddedAssets.map(e => e.id)).toEqual(['rock', 'stripes']);
    const back = courseFromXml(courseToXml(course));
    expect([...embeddedAssetMap(back).keys()].sort()).toEqual(['user:rock', 'user:stripes']);

    const fresh = await new AssetLibrary(new MemoryKV()).load();
    const r = await importEmbeddedAssets(back, fresh);
    expect(r.added).toBe(2);
    expect(fresh.resolve('user:rock')?.name).toBe('Obj rock');
    expect(fresh.resolve('user:stripes')?.kind).toBe('terrain');
    // opening again: same content, nothing added
    expect((await importEmbeddedAssets(courseFromXml(courseToXml(course)), fresh)).added).toBe(0);
  });

  it('keeps the user\'s own asset when the file has a different one with the same id (course refs follow)', async () => {
    const lib = await new AssetLibrary(new MemoryKV()).load();
    await lib.save(obj('rock', 10)); await lib.save(tex('stripes'));
    const { course } = await embedUsedAssets(courseUsing(), r => lib.resolve(r));
    const other = await new AssetLibrary(new MemoryKV()).load();
    await other.save(obj('rock', 250)); // different picture, same id
    const c = courseFromXml(courseToXml(course));
    const r = await importEmbeddedAssets(c, other);
    expect(r.remapped['user:rock']).toMatch(/^user:rock-\d+$/);
    expect(c.holes[0]!.objects[0]!.asset).toBe(r.remapped['user:rock']);
    expect(other.resolve(r.remapped['user:rock']!)?.frames[0]!.png).toBe(lib.resolve('user:rock')!.frames[0]!.png);
    expect(c.embeddedAssets.map(e => e.id)).toContain(r.remapped['user:rock']!.slice(5));
  });

  it('texture slots: reuses, frees unused, refuses a 9th texture', () => {
    const h = courseUsing().holes[0]!;
    expect(ensureTextureSlot(h, 'user:stripes')).toBe(0);
    for (let n = 2; n < 8; n++) h.extra![CUSTOM_TERRAIN_KEY + n] = 'user:t' + n;
    // slot 1 ('user:unused') has no cells: freed for the new one
    expect(ensureTextureSlot(h, 'user:new')).toBe(1);
    // unused slots were all freed; fill all 8 with textures that have cells
    for (let n = 2; n < 8; n++) h.extra![CUSTOM_TERRAIN_KEY + n] = 'user:t' + n;
    for (let n = 1; n < 8; n++) h.terrain[10 + n] = customTerrainWord(n, 0);
    expect(ensureTextureSlot(h, 'user:ninth')).toBeUndefined();
  });
});

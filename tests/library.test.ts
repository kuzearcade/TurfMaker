import { AssetLibrary, MemoryKV, RomTileIndex, checkImageAgainstRom, verifyPack, packManifest, manifestText,
  installBundledPacks, loadPackFromUrl, estimateObjectBudget, countTiles, slugId } from '../src/core/library';
import type { UserAsset } from '../src/core/model/asset';
import { encodePng, bytesToBase64 } from '../src/core/customassets/png-encode';
import { createImage, type RgbaImage } from '../src/core/gfx/image';
import { packFromXml } from '../src/core/xml/asset-xml';

/** Original procedural test art: a striped blob with 4 colours. */
function art(w: number, h: number, seed = 1): RgbaImage {
  const img = createImage(w, h);
  const cols = [[200, 40, 40], [40, 160, 60], [230, 210, 90], [30, 30, 120]];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    const inside = (x - w / 2) ** 2 / (w * w / 4) + (y - h / 2) ** 2 / (h * h / 4) < 1;
    const c = cols[(x * seed + y * 3 + ((x ^ y) & 5)) % 4]!;
    img.data[o] = c[0]!; img.data[o + 1] = c[1]!; img.data[o + 2] = c[2]!; img.data[o + 3] = inside ? 255 : 0;
  }
  return img;
}
const png = (img: RgbaImage) => bytesToBase64(encodePng(img));

function asset(id: string, img = art(32, 32), name = 'Blob'): UserAsset {
  return { id, name, author: 'tester', licence: 'CC0-1.0', kind: 'object', behaviour: { kind: 'obstacle', gameType: 4 },
    anchor: { x: 16, y: 31 }, dither: 'none', frames: [{ png: png(img), durationFrames: 1 }] };
}

describe('asset library', () => {
  it('saves, hashes, reloads from storage', async () => {
    const kv = new MemoryKV();
    const lib = await new AssetLibrary(kv).load();
    const r = await lib.save(asset('blob'));
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
    const lib2 = await new AssetLibrary(kv).load();
    expect(lib2.asset('blob')?.sha256).toBe(r.sha256);
    expect(lib2.resolve('user:blob')?.name).toBe('Blob');
    expect(lib2.customObjectResolver()('user:blob')).toEqual({ gameType: 4, decoration: false });
  });

  it('generates ids and refuses bad ones', async () => {
    const lib = await new AssetLibrary(new MemoryKV()).load();
    const a = await lib.save({ ...asset(''), name: 'My Cactus!' });
    expect(a.id).toBe('my-cactus');
    const b = await lib.save({ ...asset(''), name: 'My Cactus!' });
    expect(b.id).toBe('my-cactus-2');
    await expect(lib.save(asset('bad id/x'))).rejects.toThrow(/may only use/);
    expect(slugId('***')).toBe('asset');
  });

  it('imports with conflict handling (same hash skipped, different hash renamed)', async () => {
    const lib = await new AssetLibrary(new MemoryKV()).load();
    await lib.save(asset('tree'));
    const xml = lib.exportAssetsXml(['tree']);
    const again = await lib.importAssetsXml(xml);
    expect(again.skipped).toEqual(['tree']);
    const other = new AssetLibrary(new MemoryKV()); await other.load();
    await other.save(asset('tree', art(32, 32, 7), 'Other tree'));
    const r = await lib.importAssetsXml(other.exportAssetsXml(['tree']));
    expect(r.renamed).toEqual({ tree: 'tree-2' });
    expect(lib.asset('tree-2')?.asset.name).toBe('Other tree');
  });

  it('pack registry: add, enable/disable, version replace, same-version conflict rename, export round-trip', async () => {
    const src = await new AssetLibrary(new MemoryKV()).load();
    await src.save(asset('a1')); await src.save(asset('a2', art(48, 16, 3), 'Hedge'));
    const xml = src.exportAssetsXml(['a1', 'a2'], { id: 'garden', name: 'Garden', version: '1' });
    const lib = await new AssetLibrary(new MemoryKV()).load();
    const add = await lib.addPackXml(xml);
    expect(add.record.status).toBe('unsigned');
    expect(lib.enabledAssets().map(e => e.ref)).toEqual(['pack:garden/a1', 'pack:garden/a2']);
    expect((await lib.addPackXml(xml)).unchanged).toBe(true);
    await lib.setPackEnabled('garden', false);
    expect(lib.enabledAssets()).toEqual([]);
    expect(lib.resolve('pack:garden/a2')?.name).toBe('Hedge'); // still resolves for export
    const v2 = xml.replace('version="1"', 'version="2"');
    const rep = await lib.addPackXml(v2);
    expect(rep.replaced).toBe(true);
    expect(lib.pack('garden')?.enabled).toBe(false);
    const clash = v2.replace('name="Hedge"', 'name="Hedge B"');
    const ren = await lib.addPackXml(clash);
    expect(ren.renamedFrom).toBe('garden');
    expect(ren.record.id).toBe('garden-2');
    expect(packFromXml(lib.exportPackXml('garden'))).toEqual(packFromXml(v2));
    expect(lib.customAssetMap(['pack:garden/a1', 'user:none']).size).toBe(1);
  });

  it('guard refuses images that reproduce ROM tiles, accepts original art', async () => {
    // synthetic "ROM" tiles: two 16x16 index patterns
    const pat = (k: number) => { const p = new Uint8Array(256); for (let i = 0; i < 256; i++) p[i] = ((i * k + (i >> 4)) % 5) + 1; return p; };
    const index = RomTileIndex.fromPatterns([pat(3), pat(7)]);
    // render those patterns with an arbitrary palette, at an offset of (5, 9)
    const pal = [[0, 0, 0], [10, 20, 30], [200, 0, 0], [0, 200, 0], [0, 0, 200], [250, 250, 0]];
    const img = createImage(48, 40);
    const put = (p: Uint8Array, ox: number, oy: number) => { for (let i = 0; i < 256; i++) { const x = ox + (i & 15), y = oy + (i >> 4), o = (y * 48 + x) * 4, c = pal[p[i]!]!; img.data[o] = c[0]!; img.data[o + 1] = c[1]!; img.data[o + 2] = c[2]!; img.data[o + 3] = 255; } };
    put(pat(3), 5, 9); put(pat(7), 21, 9);
    const r = checkImageAgainstRom(img, index);
    expect(r.ok).toBe(false);
    expect(r.matches).toBe(2);
    expect(r.offset).toEqual({ x: 5, y: 9 });
    expect(checkImageAgainstRom(art(64, 64), index).ok).toBe(true);
    const lib = await new AssetLibrary(new MemoryKV(), { guard: () => index }).load();
    await expect(lib.save(asset('copy', img))).rejects.toThrow(/graphics from the game/);
    await expect(lib.save(asset('mine'))).resolves.toBeTruthy();
  });

  it('Ed25519 pack signatures verify (when the runtime supports it)', async () => {
    let keys: CryptoKeyPair;
    try { keys = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']) as CryptoKeyPair; }
    catch { return; } // runtime without Ed25519: nothing to test
    const src = await new AssetLibrary(new MemoryKV()).load();
    await src.save(asset('a1'));
    const pack = packFromXml(src.exportAssetsXml(['a1'], { id: 'official', version: '1' }));
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, keys.privateKey, new TextEncoder().encode(manifestText(await packManifest(pack)))));
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
    const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
    const trusted = [{ id: 'k1', publicKey: b64(pub) }];
    expect(await verifyPack(pack, { keyId: 'k1', signature: b64(sig) }, trusted)).toBe('valid');
    expect(await verifyPack({ ...pack, version: '2' }, { keyId: 'k1', signature: b64(sig) }, trusted)).toBe('invalid');
    expect(await verifyPack(pack, { keyId: 'k9', signature: b64(sig) }, trusted)).toBe('unknown-key');
    expect(await verifyPack(pack)).toBe('unsigned');
  });

  it('bundled packs install; URL loading is off by default', async () => {
    const src = await new AssetLibrary(new MemoryKV()).load();
    await src.save(asset('a1'));
    const lib = await new AssetLibrary(new MemoryKV()).load();
    expect(await installBundledPacks(lib, [{ file: 'x.ntmassets.xml', xml: src.exportAssetsXml(['a1'], { id: 'proj' }) }])).toEqual([]);
    expect(lib.pack('proj')?.bundled).toBe(true);
    expect(await installBundledPacks(lib)).toEqual([]); // the packs that ship with the editor
    await expect(loadPackFromUrl(lib, 'https://example.invalid/p.ntmassets.xml')).rejects.toThrow(/turned off/);
    await lib.setSettings({ allowPackUrls: true });
    await expect(loadPackFromUrl(lib, 'http://example.invalid/p.xml')).rejects.toThrow(/https/);
  });

  it('budget counts tiles', () => {
    const b = estimateObjectBudget(asset('a', art(32, 48)));
    expect(b.width).toBe(32); expect(b.height).toBe(48);
    expect(b.overheadTiles).toBeGreaterThanOrEqual(6);
    expect(b.teeViewTiles).toBeUndefined();
    expect(countTiles({ width: 16, height: 16, px: new Uint8Array(256) })).toBe(0);
  });
});

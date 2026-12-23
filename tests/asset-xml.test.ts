import { packToXml, packFromXml, assetToXml, assetFromXml, AssetXmlError } from '../src/core/xml/asset-xml';
import type { AssetPack } from '../src/core/model/asset';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const pack: AssetPack = {
  formatVersion: 1, id: 'demo', name: 'Demo & co', version: '1.0', author: 'me', licence: 'CC0-1.0', description: 'x',
  assets: [
    { id: 'palm', name: 'Palm', author: 'me', licence: 'CC0-1.0', kind: 'object', behaviour: { kind: 'obstacle', gameType: 4 },
      anchor: { x: 8, y: 30 }, collision: { x: -4, y: -4, w: 8, h: 8 }, transparent: '#ff00ff', dither: 'ordered',
      frames: [{ png: PNG, durationFrames: 1 }] },
    { id: 'moss', name: 'Moss', author: 'me', licence: 'CC0-1.0', kind: 'terrain', behaviour: { kind: 'surface', surface: 1 },
      anchor: { x: 0, y: 0 }, dither: 'none', frames: [{ png: PNG, durationFrames: 1 }, { png: PNG, durationFrames: 1 }], pieces: { 'edge-n': 1, fill: 0 } },
  ],
};

describe('asset pack XML', () => {
  it('round-trips', () => {
    const x = packToXml(pack);
    expect(packToXml(packFromXml(x))).toBe(x);
    expect(packFromXml(x)).toEqual(pack);
  });
  it('single asset round-trips', () => {
    const s = assetToXml(pack.assets[0]!);
    expect(assetFromXml(s)).toEqual(pack.assets[0]);
  });
  it('rejects non-PNG frames, duplicates and entities', () => {
    expect(() => packFromXml(packToXml(pack).replace(PNG, 'AAAA'))).toThrow(AssetXmlError);
    const dup = { ...pack, assets: [pack.assets[0]!, pack.assets[0]!] };
    expect(() => packFromXml(packToXml(dup))).toThrow(/duplicate/);
    expect(() => packFromXml('<!DOCTYPE a><assetPack/>')).toThrow(AssetXmlError);
  });
});

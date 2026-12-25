// Ground colours on the editor's map: palettes from a made-up program ROM, tiles cached per ground.
import { describe, it, expect } from 'vitest';
import { P1Image } from '../src/core/rom/p1';
import { SpriteTiles } from '../src/core/gfx/sprite-tile';
import { TerrainTileCache } from '../src/core/catalogue/pixels';
import { encodePalette } from '../src/core/customassets/objects';
import { OVERHEAD_PALETTE_LIST_ADDR, PALETTE_BANK_ADDR, RGB555_TABLE_ADDR, terrainPalettes } from '../src/core/gfx/palette';
import { greenColour, groundColour, groundMapPalettes, newThemeAsset, MAP_GROUND_SOURCES, GROUND_KINDS, otherColour, type GroundKind } from '../src/core/themes-custom';
import { RomGroundColours } from '../src/ui/ground-view';

const GRASS = { r: 0, g: 12, b: 2 }, WATER = { r: 2, g: 10, b: 24 };
const word = (c: { r: number; g: number; b: number }) => (c.r << 10) | (c.g << 5) | c.b;

/** One palette (grass at 1, water at 2) in a ground slot and in a putting-green slot; colour table = identity. */
function rom(): P1Image {
  const p = P1Image.fromFile(new Uint8Array(0x200000));
  for (let i = 0; i < 32768; i++) p.w16(RGB555_TABLE_ADDR + 2 * i, i);
  p.write(PALETTE_BANK_ADDR + 2 * 64, encodePalette([{ r: 0, g: 0, b: 0 }, GRASS, WATER]));
  [0x11, 2, 0x1a, 2, 0xffff].forEach((v, i) => p.w16(OVERHEAD_PALETTE_LIST_ADDR + 2 * i, v));
  return p;
}

describe('ground colours on the editor map', () => {
  it('recolours grass like the flight view and leaves the rest', () => {
    const p = rom(), plain = terrainPalettes(p);
    expect(groundMapPalettes(p, undefined).words).toEqual(plain.words);
    for (const kind of GROUND_KINDS) {
      const w = groundMapPalettes(p, kind).words;
      expect(w[0x11 * 16 + 1]).toBe(word(groundColour(kind, GRASS)));
      expect(w[0x11 * 16 + 2]).toBe(word(otherColour(kind, WATER)));
      expect(w[0x1a * 16 + 1]).toBe(word(greenColour(kind, GRASS)));
      expect(w.slice(0x120, 0x130)).toEqual(plain.words.slice(0x120, 0x130));
    }
  });
  it('further sources add their slots', () => {
    const p = rom(), extra = () => [{ slot: 0x1a, palette: [{ r: 0, g: 0, b: 0 }, { r: 31, g: 31, b: 31 }] }];
    MAP_GROUND_SOURCES.push(extra);
    try { expect(groundMapPalettes(p, 'snow').words[0x1a1]).toBe(0x7fff); } finally { MAP_GROUND_SOURCES.pop(); }
  });
  it('gives each theme the tiles of its ground', () => {
    const p = rom(), sprites = new SpriteTiles(new Uint8Array(128), new Uint8Array(128)), plain = new TerrainTileCache(p, sprites);
    const grounds: Record<string, GroundKind | undefined> = { 'user:a': 'snow', 'user:b': 'snow', 'user:c': 'desert', 'user:d': undefined };
    const g = new RomGroundColours(p, sprites, plain);
    expect(g.tiles('user:a')).toBe(plain);                                 // library not loaded yet
    g.setThemes(ref => ref in grounds ? newThemeAsset({ id: ref.slice(5), name: ref, png: '', base: 0, ...(grounds[ref] ? { ground: grounds[ref]! } : {}) }) : undefined);
    const snow = g.tiles('user:a');
    expect(snow).not.toBe(plain);
    expect(g.tiles('user:b')).toBe(snow);
    expect(g.tiles('user:c')).not.toBe(snow);
    for (const t of ['user:d', 'user:gone', 'game:theme/usa']) expect(g.tiles(t)).toBe(plain);
    grounds['user:a'] = 'desert';                                          // theme edited
    expect(g.tiles('user:a')).toBe(g.tiles('user:c'));
    g.enabled = false;
    expect(g.tiles('user:a')).toBe(plain);
    expect(g.kindOf('user:a')).toBe('desert');
  });
});

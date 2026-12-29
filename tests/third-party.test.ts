// Third Party Content: every shipped asset is credited; the hole templates are sane. No ROM needed.
import { readFileSync } from 'node:fs';
import { bundledPacks, AssetLibrary, MemoryKV, installBundledPacks } from '../src/core/library';
import { packFromXml, packToXml } from '../src/core/xml/asset-xml';
import { decodePng, base64ToBytes } from '../src/core/artgen/png';
import { CREDITS } from '../src/ui/about';
import { HOLE_TEMPLATES, applyTemplate, greenCentre, strokeDabs } from '../src/ui/hole-templates';
import { groupThirdParty, thirdPartyGroup, OTHER } from '../src/ui/third-party-groups';
import { emptyHole } from '../src/core/model/course';
import { listThemes } from '../src/themes-ui/model';

const packs = bundledPacks().map(p => packFromXml(p.xml));
const all = packs.flatMap(p => p.assets);

describe('third party packs', () => {
  it('names author, CC0 licence and source of every asset, also in the notices and credits', () => {
    const notices = readFileSync('THIRD_PARTY_NOTICES.md', 'utf8'), credits = CREDITS.map(c => c.who).join('; ');
    expect(all.length).toBeGreaterThan(50);
    for (const a of all) {
      expect(a.licence, a.id).toBe('CC0-1.0');
      const line = notices.split('\n').find(l => l.includes('| `' + a.id + '` |'));
      if (a.author === 'Turf Maker') { // our own work: nothing to link to
        expect(a.source, a.id).toBeUndefined(); expect(line, a.id).toContain('| Turf Maker | own work |'); continue;
      }
      expect(a.source, a.id).toMatch(/^https:\/\/(polyhaven\.com|opengameart\.org|kenney\.nl|commons\.wikimedia\.org|karsiori\.itch\.io|stealthix\.itch\.io|kaylousberg\.itch\.io|mint\.gg)\//);
      expect(line, a.id).toContain('| ' + a.author + ' | ' + a.source + ' |');
      if (a.kind === 'music') { expect(credits, a.id).toContain(a.author); expect(credits + CREDITS.map(c => c.role).join(), a.id).toContain(a.name); continue; }
      for (const n of a.author.replace(/ \(.*\)$/, '').split(/, (?!after)/)) expect(credits, a.id).toContain(n);
    }
  });
  it('pictures have the sizes and colour counts the game can show', () => {
    for (const a of all.filter(x => x.kind !== 'music')) {
      const i = decodePng(base64ToBytes(a.frames[0]!.png)), colours = new Set<number>();
      for (let k = 0; k < i.width * i.height; k++) if (i.data[k * 4 + 3]) colours.add((i.data[k * 4]! << 16) | (i.data[k * 4 + 1]! << 8) | i.data[k * 4 + 2]!);
      if (a.kind === 'backdrop') { expect([i.width, i.height], a.id).toEqual([512, 96]); expect(colours.size, a.id).toBeLessThanOrEqual(60); }
      else if (a.kind === 'terrain') { expect([i.width % 16, i.height % 16], a.id).toEqual([0, 0]); expect(i.width <= 64 && i.height <= 64, a.id).toBe(true); expect(a.behaviour.kind, a.id).toBe('surface'); }
      else { expect(i.width <= 80 && i.height <= 80, a.id).toBe(true); expect(colours.size, a.id).toBeLessThanOrEqual(15); expect(a.anchor.x < i.width && a.anchor.y < i.height, a.id).toBe(true); }
    }
  });
  it('installs as bundled, is marked for the editor, and stays off when turned off', async () => {
    const kv = new MemoryKV(), lib = await new AssetLibrary(kv).load();
    expect(await installBundledPacks(lib)).toEqual([]);
    expect(lib.enabledAssets().every(r => r.bundled)).toBe(true);
    expect(listThemes(lib, []).every(t => t.thirdParty)).toBe(true);
    await lib.setPackEnabled('third-party-skies', false);
    const again = await new AssetLibrary(kv).load(); await installBundledPacks(again);
    expect(again.pack('third-party-skies')!.enabled).toBe(false);
  });
  it('has the Christmas set: snow skies by day and night, objects and ground textures', () => {
    const p = packs.find(q => q.id === 'third-party-christmas')!, of = (k: string) => p.assets.filter(a => a.kind === k);
    expect([of('backdrop').length, of('object').length, of('terrain').length]).toEqual([4, 32, 5]);
    expect(of('backdrop').map(a => a.behaviour.kind === 'theme' && a.behaviour.ground)).toEqual(['snow', 'snow', 'moonlit', 'moonlit']);
    expect(new Set(all.map(a => a.id)).size).toBe(all.length);
  });
  it('puts every shipped object in a palette category', () => {
    const items = packs.flatMap(p => p.assets.filter(a => a.kind === 'object').map(a => ({ id: 'pack:' + p.id + '/' + a.id })));
    expect(items.filter(i => thirdPartyGroup(i.id) === OTHER)).toEqual([]);
    expect(groupThirdParty(items).map(([name, l]) => [name, l.length])).toEqual([['Christmas', 32], ['Trees', 15], ['Cacti and desert plants', 12], ['Rocks', 9], ['Logs, flowers and props', 8]]);
    expect(groupThirdParty([{ id: 'pack:third-party-objects/new-thing' }])).toEqual([[OTHER, [{ id: 'pack:third-party-objects/new-thing' }]]]);
  });
  it('keeps https sources only', () => {
    const p = { ...packs[0]!, assets: [{ ...packs[0]!.assets[0]!, source: 'javascript:alert(1)' }] };
    expect(packFromXml(packToXml(p)).assets[0]!.source).toBeUndefined();
  });
});

describe('hole templates', () => {
  it('stay inside the map, with ids and names of their own', () => {
    expect(new Set(HOLE_TEMPLATES.map(t => t.id)).size).toBe(HOLE_TEMPLATES.length);
    for (const t of HOLE_TEMPLATES) {
      expect(t.width * t.height, t.id).toBeLessThanOrEqual(11115);
      for (const d of [...t.green, ...t.bunkers ?? [], ...t.fairway.flatMap(strokeDabs), ...(t.trees ?? []).map(([x, y]) => [x, y, 1] as const), [t.tee[0], t.tee[1], 2.5] as const])
        expect(d[0] - d[2] >= 4 && d[0] + d[2] <= t.width - 4 && d[1] - d[2] >= 3 && d[1] + d[2] <= t.height - 3, t.id + ' ' + d.join()).toBe(true);
      const g = greenCentre(t), yards = Math.hypot(g.x - t.tee[0], g.y - t.tee[1]) * 4;
      expect(yards, t.id).toBeGreaterThan(t.par === 3 ? 100 : t.par === 4 ? 300 : 430);
    }
  });
  it('fill a hole: tee, 8 pins, one flag, trees in order of y', () => {
    const painter = { cells: () => {}, dab: () => {} };
    for (const t of HOLE_TEMPLATES) {
      const h = applyTemplate(emptyHole(3, t.width, t.height), t, { out: 1, rough: 2, fairway: 3, green: 4 }, painter, { asset: 'game:usa/obj/a', type: 0xa, flags: 0 });
      expect(h.number).toBe(3); expect(h.par).toBe(t.par); expect(h.pins.length).toBe(8);
      expect(h.objects.filter(o => o.type === 3).length).toBe(1);
      const ys = h.objects.filter(o => o.type === 0xa).map(o => o.y); expect(ys).toEqual([...ys].sort((a, b) => a - b));
    }
  });
});

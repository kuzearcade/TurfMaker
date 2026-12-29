/**
 * Export step for custom themes: panorama -> tiles in the C-ROM working copies, cell map, palettes
 * and palette list in free program-ROM space, then the backdrop patch (./patch.ts) with the
 * per-(slot, hole) band table. Only written when an exported hole uses a custom theme.
 */
import type { P1Image } from '../rom/p1';
import type { FreeSpaceAllocator } from '../rom/alloc';
import type { UserAsset } from '../model/asset';
import type { RgbaImage } from '../gfx/image';
import { decodePng, base64ToBytes } from '../artgen/png';
import { TilePool, TileBudgetError } from '../artgen/frame-build';
import { buildTileRefIndex, spareBlankTiles, knownBlankTile, type TileRefIndex } from '../identity/tiles';
import { encodePalette } from '../customassets/objects';
import { PALETTE_BASE, paletteBankFor } from '../customassets/patches-objects';
import { BACKDROP_TABLE } from '../catalogue/themes';
import { CodeBuf } from '../patches/m68k';
import { prepareBand, type PreparedBand } from './band';
import { fitPanorama } from './panorama';
import { GROUND_KINDS, perspectiveGround, overheadGround, cycleGround, stripGround, CYCLE_LISTS, CYCLE_LISTS_END, buildGroundCode, checkGroundSites, groundSites, isSnowy, type GroundKind } from './ground';
import { perspectiveGreens, overheadGreens, roughGreens, puttPanel, greenSprites, puttRestoreList, checkGreensSites, writeGreensPatch, MOUND_SITE, CUP_SITE, ROCK_SITE, type GreensData } from './ground-greens';
import { treeGround, checkTreeSites, writeTreePatch, TREE_ALLOC_SITES } from './ground-trees';
import { writeTeeGround } from './ground-tee';
import { writeCloseupPatch } from './ground-closeup';
import { shoreGround, buildShoreCode, SHORE_LISTS, SHORE_LISTS_SIZE, SHORE_BANK_BASE } from './ground-shore';
import { tuftGround, buildTuftCode, TUFT_PALETTE } from './ground-tuft';
import { checkHolePictureSite, holePictureGround, writeHolePictureGround } from './ground-holepic';
import { applyHouseGround, checkHouseSites } from './ground-house';
import { STRIP_PALETTE } from '../identity/tables';
import { PERSPECTIVE_PALETTE_LIST_ADDR, type Rgb5Color } from '../gfx/palette';
import { isThemeAsset, BAND_PALETTE_SLOTS, BAND_TILES, BAND_WIDTH, BAND_HEIGHT, MAX_CUSTOM_THEMES, BAND_ROWS } from './model';
import { checkBackdropSite, buildPickRoutine, buildSiteBytes, BACKDROP_SITE, BACKDROP_TABLE_SIZE, PICK_ROUTINE_SIZE } from './patch';

export interface CustomThemeIssue { level: 'error' | 'warning'; code: string; message: string; slot?: number; hole?: number }

export interface CustomThemesReport {
  issues: CustomThemeIssue[];
  themes: { ref: string; name: string; entry: number; tiles: number; newTiles: number; palettes: number; map: number; paletteList: number }[];
  tilesUsed: number;
  tilesFree: number;
  p1Bytes: number;
  patched: boolean;
  /** ground colours used (docs/format/custom-themes.md) */
  grounds: GroundKind[];
}

/** Pool of the spare blank tiles, for custom objects, themes and scene pictures. */
export function spareTilePool(c1: Uint8Array, c2: Uint8Array, idx: TileRefIndex): TilePool {
  // bands and scenes never store an all-transparent tile, so for them the pool's blank tile is only a formality
  let blank = 0; try { blank = knownBlankTile(c1, c2, idx); } catch { /* synthetic ROMs have no frames */ }
  return new TilePool(c1, c2, spareBlankTiles(c1, c2, idx), blank);
}

/** Decode a theme asset's panorama and bring it to the band size (already 512x96 for themes made in the editor). */
export function themeBand(a: UserAsset, decode: (b64: string) => RgbaImage = b => decodePng(base64ToBytes(b))): RgbaImage {
  const f = a.frames[0];
  if (!f) throw new Error('theme ' + (a.name || a.id) + ' has no panorama');
  const img = decode(f.png);
  return img.width === BAND_WIDTH && img.height === BAND_HEIGHT ? img : fitPanorama(img, { seam: 0 });
}

export function prepareThemeAsset(a: UserAsset, decode?: (b64: string) => RgbaImage): PreparedBand {
  if (!isThemeAsset(a)) throw new Error('asset ' + (a.name || a.id) + ' is not a custom theme');
  return prepareBand(themeBand(a, decode), { palettes: a.behaviour.palettes ?? 4, dither: a.dither });
}

/** Encode a band cell map: 192 x {u16 tile, u16 attribute}, column by column (attribute = palette slot << 8 | tile bits 16-19 << 4). */
export function encodeCellMap(tileNumbers: number[], tilePalette: number[]): Uint8Array {
  const c = new CodeBuf(0);
  for (let i = 0; i < BAND_TILES; i++) {
    const t = tileNumbers[i]!;
    c.w(t & 0xffff, (BAND_PALETTE_SLOTS[tilePalette[i]!]! << 8) | (((t >> 16) & 0xf) << 4));
  }
  return c.bytes();
}

/**
 * Write every custom theme used. 'backdrop' is the 128-byte (slot * 32 + hole) table already holding
 * each hole's original band (0-3, normally the visual theme table); 'custom' gives, per (slot, hole)
 * index, the custom ref to show there instead.
 */
export function applyCustomThemes(base: P1Image, image: P1Image, c1: Uint8Array, c2: Uint8Array,
  backdrop: Uint8Array, custom: Map<number, string>, assets: ReadonlyMap<string, UserAsset>, pool: FreeSpaceAllocator,
  opts: { decode?: (b64: string) => RgbaImage; /** the export's shared tile pool (default: one of its own) */ tiles?: TilePool;
    /** slots whose ranking screen shows a picture of their own (no roof snow needed) */ ownClubhouse?: ReadonlySet<number> } = {}): CustomThemesReport {
  const rep: CustomThemesReport = { issues: [], themes: [], tilesUsed: 0, tilesFree: 0, p1Bytes: 0, patched: false, grounds: [] };
  if (!custom.size) return rep;
  if (backdrop.length !== BACKDROP_TABLE_SIZE) throw new Error('backdrop table must be 128 bytes');
  try { checkBackdropSite(base); } catch (e) { rep.issues.push({ level: 'error', code: 'theme-custom-site', message: (e as Error).message }); return rep; }
  const refs = [...new Set(custom.values())].sort();
  if (refs.length > MAX_CUSTOM_THEMES) { rep.issues.push({ level: 'error', code: 'theme-custom-count', message: 'an export can hold at most ' + MAX_CUSTOM_THEMES + ' custom themes (' + refs.length + ' used)' }); return rep; }
  const alloc = (size: number, align: number, label: string, min = 0): number | undefined => {
    const tried: number[] = [];
    let a: number | undefined;
    for (;;) { a = pool.tryAlloc(size, align, label); if (a === undefined || a >= min) break; tried.push(a); }
    for (const t of tried) pool.release(t);
    if (a !== undefined) rep.p1Bytes += size;
    return a;
  };
  /** Palettes in 64-byte steps from the bank's start (the loaders address them by bank number); returns their bank numbers. */
  const allocPalettes = (pals: Rgb5Color[][], label: string): number[] | undefined => {
    const block = alloc(pals.length * 64 + 64, 16, label, PALETTE_BASE);
    if (block === undefined) return undefined;
    const at = block + ((PALETTE_BASE - block) % 64 + 64) % 64;
    pals.forEach((p, k) => image.write(at + 64 * k, encodePalette(p)));
    return pals.map((_, k) => paletteBankFor(at + 64 * k));
  };
  // ground colours: one set of palettes per kind, shared by all themes that use it
  const groundOf = (ref: string): GroundKind | undefined => { const a = assets.get(ref); return isThemeAsset(a) ? a.behaviour.ground : undefined; };
  const kinds = GROUND_KINDS.filter(k => refs.some(r => groundOf(r) === k));
  type Banks = [slot: number, bank: number][];
  const grounds = new Map<GroundKind, { view: Banks; overhead: Banks; cycle: [offset: number, bank: number][]; shore: [offset: number, bank: number][]; strip: number; tuft: number; holePicture: number; greens: GreensData; scenery: [bank: number, to: number][] }>();
  if (kinds.length) {
    try { checkGroundSites(base); checkGreensSites(base); checkTreeSites(base); checkHolePictureSite(base); checkHouseSites(base); } catch (e) { rep.issues.push({ level: 'error', code: 'theme-ground-site', message: (e as Error).message }); return rep; }
    for (const kind of kinds) {
      const pals: Rgb5Color[][] = [], seen = new Map<string, number>();
      const add = (p: Rgb5Color[]) => { const key = encodePalette(p).join(); let i = seen.get(key); if (i === undefined) { i = pals.push(p) - 1; seen.set(key, i); } return i; };
      const slots = (l: { slot: number; palette: Rgb5Color[] }[]) => l.map(g => [g.slot, add(g.palette)] as const);
      const view = slots([...perspectiveGround(base, kind), ...perspectiveGreens(base, kind, PERSPECTIVE_PALETTE_LIST_ADDR)]);
      const over = slots([...overheadGround(base, kind), ...overheadGreens(base, kind)]);
      const cyc = cycleGround(base, kind).map(g => [g.offset, add(g.palette)] as const);
      const rough = slots(roughGreens(base, kind)), panel = slots(puttPanel(base, kind));
      const scenery = [...treeGround(base, kind), ...greenSprites(base, kind)].map(g => [g.bank, add(g.palette)] as const);
      const shore = shoreGround(base, kind).map(g => [g.offset, add(g.palette)] as const);
      const strip = add(stripGround(base, kind)), tuft = add(tuftGround(base, kind)), holePicture = add(holePictureGround(base, kind));
      const banks = allocPalettes(pals, 'ground palettes ' + kind);
      if (!banks || shore.some(([, i]) => banks[i]! < SHORE_BANK_BASE)) { rep.issues.push({ level: 'error', code: 'theme-custom-space', message: 'no program ROM space for the ground colours' }); return rep; }
      const at = (l: (readonly [number, number])[]) => l.map(([s, i]) => [s, banks[i]!] as [number, number]);
      grounds.set(kind, { view: at(view), overhead: at(over), cycle: at(cyc), shore: at(shore), strip: banks[strip]!, tuft: banks[tuft]!, holePicture: banks[holePicture]!,
        greens: { rough: at(rough), putt: puttRestoreList(base, at(over), at(panel)) }, scenery: at(scenery) });
    }
  }
  const tilePool = opts.tiles ?? spareTilePool(c1, c2, buildTileRefIndex(base));
  const writtenBefore = tilePool.written.length;
  const entries: { map: number; list: number }[] = [];
  for (let c = 0; c < 4; c++) entries.push({ map: base.u32(BACKDROP_TABLE + 8 * c), list: base.u32(BACKDROP_TABLE + 8 * c + 4) });
  const entryOf = new Map<string, number>();
  for (const ref of refs) {
    const a = assets.get(ref);
    const name = a?.name || ref;
    if (!a) { rep.issues.push({ level: 'error', code: 'theme-custom-missing', message: 'custom theme "' + ref + '" is used but not supplied' }); continue; }
    let band: PreparedBand;
    try { band = prepareThemeAsset(a, opts.decode); } catch (e) { rep.issues.push({ level: 'error', code: 'theme-custom-asset', message: (e as Error).message }); continue; }
    const before = tilePool.written.length;
    // each tile is stored once per (pixels, palette) pair; the pool merges identical pixel data, and a
    // palette lives in the attribute, so identical pixels with other palettes still share the tile
    let numbers: number[];
    try { numbers = band.tiles.map(px => tilePool.place(px)); }
    catch (e) { rep.issues.push({ level: 'error', code: 'theme-custom-tiles', message: 'theme "' + name + '": ' + (e instanceof TileBudgetError ? 'not enough free sprite tiles left for its panorama (' + e.message + '); use fewer custom themes, objects or textures, or a simpler picture' : (e as Error).message) }); continue; }
    const mapBytes = encodeCellMap(numbers, band.tilePalette);
    const map = alloc(mapBytes.length, 2, 'theme map ' + name);
    const np = band.palettes.length;
    const banks = allocPalettes(band.palettes, 'theme palettes ' + name);
    const listBytes = (() => { const c = new CodeBuf(0); return c; })();
    if (map === undefined || banks === undefined) { rep.issues.push({ level: 'error', code: 'theme-custom-space', message: 'no program ROM space for theme "' + name + '"' }); continue; }
    banks.forEach((b, k) => listBytes.w(BAND_PALETTE_SLOTS[k]!, b));
    // the band routine loads this list after the shot-setup list, so ground slots given here win
    const ground = groundOf(ref);
    if (ground) for (const [slot, bank] of grounds.get(ground)!.view) listBytes.w(slot, bank);
    listBytes.w(0xffff);
    const lb = listBytes.bytes();
    const list = alloc(lb.length, 2, 'theme palette list ' + name);
    if (list === undefined) { rep.issues.push({ level: 'error', code: 'theme-custom-space', message: 'no program ROM space for theme "' + name + '"' }); continue; }
    image.write(map, mapBytes);
    image.write(list, lb);
    const entry = entries.length;
    entries.push({ map, list });
    entryOf.set(ref, entry);
    rep.themes.push({ ref, name, entry, tiles: band.distinctTiles, newTiles: tilePool.written.length - before, palettes: np, map, paletteList: list });
  }
  rep.tilesUsed = tilePool.written.length - writtenBefore; rep.tilesFree = tilePool.remaining;
  if (rep.issues.some(i => i.level === 'error')) return rep;
  const table = backdrop.slice();
  for (const [i, ref] of custom) table[i] = entryOf.get(ref)!;
  // rows: a hole 0 or 19..31 lookup behaves like hole 1 (as the visual table does)
  for (let s = 0; s < 4; s++) {
    const h1 = table[s * 32 + 1]!;
    table[s * 32] = h1;
    for (let h = 19; h < 32; h++) table[s * 32 + h] = h1;
  }
  const ec = new CodeBuf(0);
  for (const e of entries) ec.l(e.map).l(e.list);
  const eb = ec.bytes();
  const tAddr = alloc(BACKDROP_TABLE_SIZE, 2, 'theme band table');
  const eAddr = alloc(eb.length, 2, 'theme band entries');
  const pAddr = alloc(PICK_ROUTINE_SIZE, 2, 'theme band routine');
  if (tAddr === undefined || eAddr === undefined || pAddr === undefined) { rep.issues.push({ level: 'error', code: 'theme-custom-space', message: 'no program ROM space for the custom theme patch' }); return rep; }
  image.write(tAddr, table);
  image.write(eAddr, eb);
  image.write(pAddr, buildPickRoutine(pAddr, tAddr, eAddr));
  image.write(BACKDROP_SITE, buildSiteBytes(pAddr));
  if (kinds.length && !writeGroundPatch()) return rep;
  rep.patched = true;
  return rep;

  /** Flight view and hole strip: per-hole ground number, its palette list and strip palette, two routines, four sites. */
  function writeGroundPatch(): boolean {
    const numbers = new Uint8Array(BACKDROP_TABLE_SIZE);
    for (const [i, ref] of custom) { const g = groundOf(ref); if (g) numbers[i] = kinds.indexOf(g) + 1; }
    for (let s = 0; s < 4; s++) { const h1 = numbers[s * 32 + 1]!; numbers[s * 32] = h1; numbers.fill(h1, s * 32 + 19, s * 32 + 32); }
    const lists = [[] as [number, number][], ...kinds.map(k => grounds.get(k)!.overhead)].map(l => { const c = new CodeBuf(0); for (const [slot, bank] of l) c.w(slot, bank); c.w(0xffff); return c.bytes(); });
    const strips = [STRIP_PALETTE, ...kinds.map(k => grounds.get(k)!.strip)];
    const nAddr = alloc(numbers.length, 2, 'ground table');
    const lAddrs = lists.map((l, i) => alloc(l.length, 2, 'ground palette list ' + i));
    const pAddr = alloc(lists.length * 4, 2, 'ground list addresses'), sAddr = alloc(strips.length * 4, 2, 'ground strip palettes');
    const copies = kinds.map(k => { const c = base.slice(CYCLE_LISTS, CYCLE_LISTS_END - CYCLE_LISTS).slice(); for (const [o, bank] of grounds.get(k)!.cycle) { c[o] = bank >> 8; c[o + 1] = bank & 0xff; } return c; });
    const yAddrs = copies.map((c, i) => alloc(c.length, 2, 'ground water animation ' + kinds[i]));
    const dAddr = alloc(strips.length * 4, 2, 'ground water animation offsets');
    const shores = kinds.map(k => { const c = base.slice(SHORE_LISTS, SHORE_LISTS_SIZE).slice(); for (const [o, bank] of grounds.get(k)!.shore.map(([o, b]) => [o, b - SHORE_BANK_BASE] as const)) { c[o] = bank >> 8; c[o + 1] = bank & 0xff; } return c; });
    const shAddrs = shores.map((c, i) => alloc(c.length, 2, 'ground far bank ' + kinds[i]));
    const soAddr = alloc(strips.length * 4, 2, 'ground far bank offsets'), shAddr = alloc(buildShoreCode(0, 0, 0).length, 2, 'ground far bank routine');
    const tufts = [TUFT_PALETTE, ...kinds.map(k => grounds.get(k)!.tuft)];
    const tbAddr = alloc(tufts.length * 4, 2, 'ground tuft palettes'), tcAddr = alloc(buildTuftCode(0, 0, 0).length, 2, 'ground tuft routine');
    const cAddr = alloc(buildGroundCode(0, 0, 0, 0, 0).bytes.length, 2, 'ground routines');
    if (nAddr === undefined || pAddr === undefined || sAddr === undefined || cAddr === undefined || tbAddr === undefined || tcAddr === undefined || dAddr === undefined || soAddr === undefined || shAddr === undefined || shAddrs.some(x => x === undefined) || yAddrs.some(x => x === undefined) || lAddrs.some(x => x === undefined)) {
      rep.issues.push({ level: 'error', code: 'theme-custom-space', message: 'no program ROM space for the ground colour patch' }); return false;
    }
    image.write(nAddr, numbers);
    lists.forEach((l, i) => image.write(lAddrs[i]!, l));
    const pc = new CodeBuf(0); for (const x of lAddrs) pc.l(x!); image.write(pAddr, pc.bytes());
    const sc = new CodeBuf(0); for (const x of strips) sc.l(x); image.write(sAddr, sc.bytes());
    copies.forEach((c, i) => image.write(yAddrs[i]!, c));
    const dc = new CodeBuf(0); dc.l(0); for (const y of yAddrs) dc.l((y! - CYCLE_LISTS) >>> 0); image.write(dAddr, dc.bytes());
    const code = buildGroundCode(cAddr, nAddr, pAddr, sAddr, dAddr);
    image.write(cAddr, code.bytes);
    if (!writeGreensPatch(image, alloc, nAddr, kinds.map(k => grounds.get(k)!.greens))) {
      rep.issues.push({ level: 'error', code: 'theme-custom-space', message: 'no program ROM space for the putting green colours' }); return false;
    }
    // trees, far greens and mounds; after the custom object and canopy patches, whose hooks it passes on to
    if (!writeTreePatch(image, nAddr, kinds.map(k => grounds.get(k)!.scenery), alloc, [...TREE_ALLOC_SITES, MOUND_SITE, CUP_SITE, ROCK_SITE])) {
      rep.issues.push({ level: 'error', code: 'theme-custom-space', message: 'no program ROM space for the tree colours' }); return false;
    }
    const tee = writeTeeGround({ base, image, kinds, table: nAddr, alloc, allocPalettes });
    if (tee) { rep.issues.push({ level: 'error', code: 'theme-ground-tee', message: tee }); return false; }
    const lie = writeCloseupPatch({ base, image, kinds, table: nAddr, alloc, allocPalettes });
    if (lie) { rep.issues.push({ level: 'error', code: 'theme-ground-lie', message: lie }); return false; }
    const tc = new CodeBuf(0); for (const x of tufts) tc.l(x); image.write(tbAddr, tc.bytes());
    image.write(tcAddr, buildTuftCode(tcAddr, nAddr, tbAddr));
    shores.forEach((c, i) => image.write(shAddrs[i]!, c));
    const oc = new CodeBuf(0); oc.l(0); for (const x of shAddrs) oc.l((x! - SHORE_LISTS) >>> 0); image.write(soAddr, oc.bytes());
    image.write(shAddr, buildShoreCode(shAddr, nAddr, soAddr));
    for (const s of groundSites()) image.write(s.addr, s.replacement({ ...code.hooks, tuft: tcAddr, shore: shAddr }));
    if (!writeHolePictureGround(image, alloc, nAddr, kinds.map(k => grounds.get(k)!.holePicture))) {
      rep.issues.push({ level: 'error', code: 'theme-custom-space', message: 'no program ROM space for the hole picture colours' }); return false;
    }
    const house = applyHouseGround({ base, image, c1, c2, kinds, table: nAddr, tiles: tilePool, alloc, allocPalettes,
      snowSlots: new Set([0, 1, 2, 3].filter(s => !opts.ownClubhouse?.has(s) && isSnowy(kinds[numbers[s * 32 + 1]! - 1]))) });
    for (const message of house.warnings) rep.issues.push({ level: 'warning', code: 'theme-house', message });
    if (house.error) { rep.issues.push({ level: 'error', code: 'theme-custom-space', message: house.error }); return false; }
    rep.tilesUsed = tilePool.written.length - writtenBefore; rep.tilesFree = tilePool.remaining;
    rep.grounds = kinds;
    return true;
  }
}

/** Rough budget of one theme before an export: distinct tiles (sprite ROM) and program ROM bytes. */
export function themeBudget(band: PreparedBand): { tiles: number; p1Bytes: number } {
  return { tiles: band.distinctTiles, p1Bytes: BAND_TILES * 4 + band.palettes.length * 64 + 64 + band.palettes.length * 4 + 2 + 8 };
}
void BAND_ROWS;

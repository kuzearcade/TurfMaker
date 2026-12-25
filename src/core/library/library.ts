/**
 * User asset library and pack registry (Phase 2c/2d). Storage goes through a KV adapter
 * (IndexedDB in the browser, memory in tests). All content is the users' own work: every image is
 * checked against the loaded ROM's tiles (guard.ts) before it is stored or imported.
 *
 * References used by courses and the export:
 *   user:<assetId>              an asset in the personal library
 *   pack:<packId>/<assetId>     an asset in an enabled pack
 */
import type { AssetPack, UserAsset } from '../model/asset';
import { ASSET_FORMAT_VERSION } from '../model/asset';
import { packFromXml, packToXml, AssetXmlError } from '../xml/asset-xml';
import { decodePng, base64ToBytes } from '../artgen/png';
import { parseMidi } from '../music/midi';
import { objectBehaviour } from '../customassets/objects';
import type { RgbaImage } from '../gfx/image';
import type { KV } from './kv';
import { assetHash, sha256HexOf } from './hash';
import { checkImageAgainstRom, type RomTileIndex } from './guard';
import { verifyPack, type SignatureStatus, type TrustedKey, TRUSTED_PACK_KEYS } from './signature';

export interface LibraryAsset { id: string; sha256: string; asset: UserAsset; added: string; updated: string }
export interface PackSignature { keyId: string; signature: string }
export interface PackRecord {
  id: string;
  sha256: string;          // of the pack XML text
  pack: AssetPack;
  enabled: boolean;
  bundled: boolean;
  signature?: PackSignature;
  status: SignatureStatus;
  added: string;
}
export interface LibrarySettings {
  /** Loading packs from a URL needs a network request; off by default (see docs/format/asset-packs.md). */
  allowPackUrls: boolean;
}
export const DEFAULT_SETTINGS: LibrarySettings = { allowPackUrls: false };

export interface ResolvedAsset { ref: string; asset: UserAsset; source: 'custom' | 'pack'; packId?: string; packName?: string; /** from a pack that ships with the editor (Third Party Content) */ bundled?: boolean }

export class LibraryError extends Error {}

export interface LibraryOptions {
  /** ROM tile index for the game-graphics guard; when absent images are not checked (no ROM loaded). */
  guard?: () => RomTileIndex | undefined;
  now?: () => string;
  trustedKeys?: readonly TrustedKey[];
  /** custom PNG decoder (tests) */
  decode?: (b64: string) => { width: number; height: number; data: Uint8ClampedArray };
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export function isValidAssetId(id: string): boolean { return ID_RE.test(id); }
export function slugId(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return s || 'asset';
}

export class AssetLibrary {
  private assetMap = new Map<string, LibraryAsset>();
  private packMap = new Map<string, PackRecord>();
  private settingsValue: LibrarySettings = { ...DEFAULT_SETTINGS };
  private listeners = new Set<() => void>();
  private loaded = false;

  constructor(private kv: KV, private opts: LibraryOptions = {}) {}

  private now(): string { return this.opts.now?.() ?? new Date().toISOString(); }
  private emit(): void { for (const f of this.listeners) f(); }
  onChange(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  async load(): Promise<this> {
    for (const a of await this.kv.all<LibraryAsset>('assets')) this.assetMap.set(a.id, a);
    for (const p of await this.kv.all<PackRecord>('packs')) this.packMap.set(p.id, p);
    this.settingsValue = { ...DEFAULT_SETTINGS, ...(await this.kv.get<LibrarySettings>('settings', 'settings')) };
    this.loaded = true;
    this.emit();
    return this;
  }
  get isLoaded(): boolean { return this.loaded; }

  assets(): LibraryAsset[] { return [...this.assetMap.values()].sort((a, b) => a.asset.name.localeCompare(b.asset.name) || a.id.localeCompare(b.id)); }
  packs(): PackRecord[] { return [...this.packMap.values()].sort((a, b) => a.pack.name.localeCompare(b.pack.name) || a.id.localeCompare(b.id)); }
  asset(id: string): LibraryAsset | undefined { return this.assetMap.get(id); }
  pack(id: string): PackRecord | undefined { return this.packMap.get(id); }
  get settings(): LibrarySettings { return { ...this.settingsValue }; }

  async setSettings(s: Partial<LibrarySettings>): Promise<void> {
    this.settingsValue = { ...this.settingsValue, ...s };
    await this.kv.put('settings', 'settings', this.settingsValue);
    this.emit();
  }

  // ------------------------------------------------------------ guard

  /** Message when the picture reproduces game graphics, undefined when it is fine (or no ROM is loaded). */
  checkPicture(img: RgbaImage): string | undefined {
    const index = this.opts.guard?.();
    const r = index ? checkImageAgainstRom(img, index) : undefined;
    return r && !r.ok ? r.message : undefined;
  }

  /** Throws LibraryError when any frame is unreadable, too big or (unless 'trusted') reproduces game graphics. */
  checkAsset(a: UserAsset, trusted = false): void {
    if (a.kind === 'music') { try { parseMidi(base64ToBytes(a.midi ?? '')); } catch (e) { throw new LibraryError('"' + (a.name || a.id) + '": ' + (e as Error).message); } return; }
    for (const [i, f] of a.frames.entries()) {
      let img;
      try { img = (this.opts.decode ?? ((b: string) => decodePng(base64ToBytes(b))))(f.png); }
      catch (e) { throw new LibraryError('Frame ' + (i + 1) + ' of "' + (a.name || a.id) + '" is not a readable PNG: ' + (e as Error).message); }
      if (img.width > 1024 || img.height > 1024) throw new LibraryError('"' + (a.name || a.id) + '" is larger than 1024x1024 pixels.');
      const bad = trusted ? undefined : this.checkPicture(img);
      if (bad) throw new LibraryError('"' + (a.name || a.id) + '": ' + bad);
    }
  }

  // ------------------------------------------------------------ personal library

  /** Unused id derived from 'base' (base, base-2, base-3, ...). */
  freeId(base: string, taken: (id: string) => boolean = id => this.assetMap.has(id)): string {
    const b = isValidAssetId(base) ? base.slice(0, 56) : slugId(base);
    if (!taken(b)) return b;
    for (let n = 2; ; n++) { const id = b + '-' + n; if (!taken(id)) return id; }
  }

  /** Add or update an asset (same id = update). Returns the stored record. */
  async save(asset: UserAsset): Promise<LibraryAsset> {
    const a = structuredClone(asset);
    if (!a.id) a.id = this.freeId(slugId(a.name));
    if (!isValidAssetId(a.id)) throw new LibraryError('Asset id "' + a.id + '" may only use letters, digits, . _ - (max 64).');
    if (!a.frames.length && a.kind !== 'music') throw new LibraryError('An asset needs at least one picture.');
    this.checkAsset(a);
    const sha256 = await assetHash(a);
    const prev = this.assetMap.get(a.id);
    const rec: LibraryAsset = { id: a.id, sha256, asset: a, added: prev?.added ?? this.now(), updated: this.now() };
    this.assetMap.set(a.id, rec);
    await this.kv.put('assets', a.id, rec);
    this.emit();
    return rec;
  }

  async remove(id: string): Promise<void> {
    this.assetMap.delete(id);
    await this.kv.delete('assets', id);
    this.emit();
  }

  /**
   * Import assets (from a single-asset file or a pack) into the personal library.
   * Same id + same content: skipped. Same id + different content: stored under a new id.
   */
  async importAssets(list: UserAsset[]): Promise<{ added: LibraryAsset[]; skipped: string[]; renamed: Record<string, string> }> {
    for (const a of list) this.checkAsset(a);
    const added: LibraryAsset[] = [], skipped: string[] = [], renamed: Record<string, string> = {};
    for (const a of list) {
      const h = await assetHash(a);
      const prev = this.assetMap.get(a.id);
      if (prev && prev.sha256 === h) { skipped.push(a.id); continue; }
      let copy = a;
      if (prev) {
        const id = this.freeId(a.id);
        renamed[a.id] = id;
        copy = { ...structuredClone(a), id };
      }
      added.push(await this.save(copy));
    }
    return { added, skipped, renamed };
  }

  /** Import an .ntmassets.xml file into the personal library (one asset or many). */
  async importAssetsXml(xml: string) {
    let p: AssetPack;
    try { p = packFromXml(xml); } catch (e) { throw new LibraryError(e instanceof AssetXmlError ? e.message : 'Could not read the asset file: ' + (e as Error).message); }
    return this.importAssets(p.assets);
  }

  /** Export library assets as an .ntmassets.xml pack (also used for a single asset). */
  exportAssetsXml(ids: string[], meta: Partial<Omit<AssetPack, 'assets' | 'formatVersion'>> = {}): string {
    const assets = ids.map(id => { const r = this.assetMap.get(id); if (!r) throw new LibraryError('No asset ' + id); return r.asset; });
    const first = assets[0];
    const pack: AssetPack = {
      formatVersion: ASSET_FORMAT_VERSION,
      id: meta.id ?? (assets.length === 1 && first ? 'single-' + first.id : 'pack-' + Date.now().toString(36)),
      name: meta.name ?? (assets.length === 1 && first ? first.name : 'My assets'),
      version: meta.version ?? '1',
      author: meta.author ?? (first?.author ?? ''),
      licence: meta.licence ?? (first?.licence ?? ''),
      description: meta.description ?? '',
      assets,
    };
    return packToXml(pack);
  }

  // ------------------------------------------------------------ packs

  /**
   * Add a pack to the registry. Same id + same text: no change. Same id, different version:
   * replaces the stored pack (keeps enabled). Same id and version but different content: stored under a new id.
   */
  async addPackXml(xml: string, o: { signature?: PackSignature; bundled?: boolean; enabled?: boolean } = {}): Promise<{ record: PackRecord; renamedFrom?: string; replaced?: boolean; unchanged?: boolean }> {
    let pack: AssetPack;
    try { pack = packFromXml(xml); } catch (e) { throw new LibraryError(e instanceof AssetXmlError ? e.message : 'Could not read the pack: ' + (e as Error).message); }
    if (!isValidAssetId(pack.id)) throw new LibraryError('Pack id "' + pack.id + '" may only use letters, digits, . _ - (max 64).');
    const sha256 = await sha256HexOf(xml);
    const same = this.packMap.get(pack.id);
    if (same?.sha256 === sha256) return { record: same, unchanged: true }; // checked when it was installed
    // packs in the build were checked against the game's graphics before release (packs/README.md); doing it here would hold up the first start
    for (const a of pack.assets) this.checkAsset(a, !!o.bundled);
    const status = await verifyPack(pack, o.signature, this.opts.trustedKeys ?? TRUSTED_PACK_KEYS);
    const prev = this.packMap.get(pack.id);
    let renamedFrom: string | undefined, replaced = false;
    if (prev) {
      if (prev.pack.version !== pack.version) replaced = true;
      else {
        renamedFrom = pack.id;
        pack = { ...pack, id: this.freeId(pack.id, id => this.packMap.has(id)) };
      }
    }
    const rec: PackRecord = {
      id: pack.id, sha256, pack, enabled: o.enabled ?? (replaced ? prev!.enabled : true), bundled: !!o.bundled,
      status, added: this.now(), ...(o.signature ? { signature: o.signature } : {}),
    };
    this.packMap.set(rec.id, rec);
    await this.kv.put('packs', rec.id, rec);
    this.emit();
    return { record: rec, ...(renamedFrom ? { renamedFrom } : {}), ...(replaced ? { replaced } : {}) };
  }

  async setPackEnabled(id: string, enabled: boolean): Promise<void> {
    const p = this.packMap.get(id); if (!p) return;
    p.enabled = enabled;
    await this.kv.put('packs', id, p);
    this.emit();
  }

  async removePack(id: string): Promise<void> {
    this.packMap.delete(id);
    await this.kv.delete('packs', id);
    this.emit();
  }

  exportPackXml(id: string): string {
    const p = this.packMap.get(id); if (!p) throw new LibraryError('No pack ' + id);
    return packToXml(p.pack);
  }

  // ------------------------------------------------------------ lookups for the catalogue and export

  /** Personal assets plus assets of enabled packs. */
  enabledAssets(): ResolvedAsset[] {
    const out: ResolvedAsset[] = this.assets().map(r => ({ ref: 'user:' + r.id, asset: r.asset, source: 'custom' as const }));
    for (const p of this.packs()) if (p.enabled) for (const a of p.pack.assets)
      out.push({ ref: 'pack:' + p.id + '/' + a.id, asset: a, source: 'pack', packId: p.id, packName: p.pack.name, ...(p.bundled ? { bundled: true } : {}) });
    return out;
  }

  /** Asset for a user:/pack: reference (pack assets resolve even if the pack is disabled, so old courses still export). */
  resolve(ref: string): UserAsset | undefined {
    if (ref.startsWith('user:')) return this.assetMap.get(ref.slice(5))?.asset;
    if (ref.startsWith('pack:')) {
      const rest = ref.slice(5); const i = rest.indexOf('/');
      if (i < 0) return undefined;
      return this.packMap.get(rest.slice(0, i))?.pack.assets.find(a => a.id === rest.slice(i + 1));
    }
    return undefined;
  }

  /** Map of every reference used by the given ids -> asset, for ExportOptions.customAssets. */
  customAssetMap(refs: Iterable<string>): Map<string, UserAsset> {
    const m = new Map<string, UserAsset>();
    for (const r of refs) { const a = this.resolve(r); if (a) m.set(r, a); }
    return m;
  }

  /** Resolver for modelHoleToCore(m, { customObject }). */
  customObjectResolver(): (ref: string) => { gameType: number; decoration: boolean } | undefined {
    return ref => {
      const a = this.resolve(ref);
      if (!a || a.kind !== 'object') return undefined;
      try { return objectBehaviour(a); } catch { return undefined; }
    };
  }
}

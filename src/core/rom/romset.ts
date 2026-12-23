/**
 * The user's turfmast ROM set held in memory. Original bytes are kept untouched;
 * edits go to working copies, and exportZip() writes a new archive in which only
 * files whose bytes changed are replaced (entry order, names and dates kept).
 */
import { readZip, writeZip, type ZipArchive, type ZipEntry } from '../zip/zip';
import { P1Image } from './p1';
import { TURFMAST_FILES, type TurfmastFile, findSetFile, validateTurfmast, type ValidationReport } from './validate';

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export class RomSet {
  /** Archive as loaded (entries hold the original bytes; never mutated). */
  readonly archive: ZipArchive;
  readonly validation: ValidationReport;
  private names = new Map<TurfmastFile, string>();
  private working = new Map<TurfmastFile, Uint8Array>();
  private p1Image?: P1Image;

  private constructor(archive: ZipArchive, validation: ValidationReport) {
    this.archive = archive;
    this.validation = validation;
    for (const f of validation.files) if (f.foundAs) this.names.set(f.name, f.foundAs);
  }

  /** Load from a zip (bytes or browser File). Validation result is attached, not enforced. */
  static async fromZip(src: Uint8Array | Blob): Promise<RomSet> {
    const archive = await readZip(src);
    return RomSet.fromArchive(archive);
  }

  static async fromArchive(archive: ZipArchive): Promise<RomSet> {
    const map = new Map(archive.entries.map((e) => [e.name, e.data] as [string, Uint8Array]));
    return new RomSet(archive, await validateTurfmast(map));
  }

  private entry(name: TurfmastFile): ZipEntry {
    const found = this.names.get(name);
    const e = found ? this.archive.entries.find((x) => x.name === found) : undefined;
    if (!e) throw new Error(name + ' is missing from the ROM set');
    return e;
  }

  has(name: TurfmastFile): boolean { return this.names.has(name); }

  /** Original bytes as loaded (do not mutate). */
  original(name: TurfmastFile): Uint8Array { return this.entry(name).data; }

  /** Mutable working copy of a raw file (copied on first access). For P1 use p1(). */
  raw(name: TurfmastFile): Uint8Array {
    if (name === '200-p1.p1') throw new Error('use p1() for the program ROM');
    let w = this.working.get(name);
    if (!w) { w = this.original(name).slice(); this.working.set(name, w); }
    return w;
  }

  get c1(): Uint8Array { return this.raw('200-c1.c1'); }
  get c2(): Uint8Array { return this.raw('200-c2.c2'); }
  get s1(): Uint8Array { return this.raw('200-s1.s1'); }

  /** Mutable CPU-ordered P1 working image. */
  p1(): P1Image {
    if (!this.p1Image) this.p1Image = P1Image.fromFile(this.original('200-p1.p1'));
    return this.p1Image;
  }

  /** Fresh read-only-by-convention P1 image of the original bytes. */
  originalP1(): P1Image { return P1Image.fromFile(this.original('200-p1.p1')); }

  /** Current on-disk bytes of a file (working copy if edited). */
  current(name: TurfmastFile): Uint8Array {
    if (name === '200-p1.p1') return this.p1Image ? this.p1Image.toFile() : this.original(name);
    return this.working.get(name) ?? this.original(name);
  }

  /** Files whose current bytes differ from the loaded originals. */
  changedFiles(): TurfmastFile[] {
    return TURFMAST_FILES.filter((n) => this.has(n) && (n === '200-p1.p1' ? !!this.p1Image : this.working.has(n)) && !equalBytes(this.current(n), this.original(n)));
  }

  /** Discard all edits. */
  reset(): void { this.working.clear(); this.p1Image = undefined; }

  /**
   * Build a new zip: every entry of the loaded archive in its original order and
   * with its original date; changed set files get the new bytes (and the current date).
   */
  exportZip(opts: { level?: number } = {}): Uint8Array {
    const changed = new Set(this.changedFiles().map((n) => this.names.get(n)!));
    const now = new Date();
    const byName = new Map<string, TurfmastFile>();
    for (const [k, v] of this.names) byName.set(v, k);
    return writeZip(this.archive.entries.map((e) => {
      const setName = byName.get(e.name);
      if (setName && changed.has(e.name)) return { name: e.name, data: this.current(setName), date: now };
      return { name: e.name, data: e.data, date: e.date, method: e.method };
    }), { level: opts.level });
  }

  /** Changed files as raw bytes (for "download changed files" and patch generation). */
  changedFileBytes(): Map<TurfmastFile, Uint8Array> {
    return new Map(this.changedFiles().map((n) => [n, this.current(n)] as [TurfmastFile, Uint8Array]));
  }
}

export { findSetFile };

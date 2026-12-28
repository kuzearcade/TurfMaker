/** Places maps, palettes and lists in free program ROM space; equal data is stored once. */
import type { P1Image } from '../rom/p1';
import type { FreeSpaceAllocator } from '../rom/alloc';
import { PALETTE_BASE, paletteBankFor } from '../customassets/patches-objects';

export class SpaceError extends Error {}

export class SceneStore {
  /** bytes placed so far */
  bytes = 0;
  private stored = new Map<string, number>();
  private banks = new Map<string, number>();
  constructor(private readonly image: P1Image, private readonly pool: FreeSpaceAllocator) {}

  alloc(size: number, align: number, label: string, min = 0): number {
    const tried: number[] = [];
    let a: number | undefined;
    for (;;) { a = this.pool.tryAlloc(size, align, label); if (a === undefined || a >= min) break; tried.push(a); }
    for (const t of tried) this.pool.release(t);
    if (a === undefined) throw new SpaceError('no program ROM space for the ' + label);
    this.bytes += size;
    return a;
  }
  put(bytes: Uint8Array, label: string): number {
    const k = bytes.join(); let at = this.stored.get(k);
    if (at === undefined) { at = this.alloc(bytes.length, 2, label); this.image.write(at, bytes); this.stored.set(k, at); }
    return at;
  }
  /** 64-byte palettes at addresses the game's loaders can reach; returns their bank numbers. */
  putPalettes(pals: Uint8Array[], label: string): number[] {
    const fresh = [...new Map(pals.map(p => [p.join(), p])).entries()].filter(([k]) => !this.banks.has(k));
    if (fresh.length) {
      const block = this.alloc(fresh.length * 64 + 64, 16, label, PALETTE_BASE), at = block + ((PALETTE_BASE - block) % 64 + 64) % 64;
      fresh.forEach(([k, p], i) => { this.image.write(at + 64 * i, p); this.banks.set(k, paletteBankFor(at + 64 * i)); });
    }
    return pals.map(p => this.banks.get(p.join())!);
  }
}

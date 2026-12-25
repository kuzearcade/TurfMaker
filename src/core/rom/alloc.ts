/**
 * Free-space allocator over a set of address ranges (half-open [start, end)).
 * Used for P1 free space, C-ROM tile indices and palette rows alike: the unit is
 * whatever the caller's address space counts (bytes, tiles, rows).
 */
export interface Range { start: number; end: number }

export interface Allocation { start: number; size: number; label: string; kind: 'alloc' | 'reserve' }

export interface UsageReport {
  total: number;
  used: number;
  free: number;
  largestFree: number;
  freeRanges: Range[];
  allocations: Allocation[];
}

export class AllocError extends Error {}

function normalize(ranges: Range[]): Range[] {
  const rs = ranges.filter((r) => r.end > r.start).map((r) => ({ ...r })).sort((a, b) => a.start - b.start);
  const out: Range[] = [];
  for (const r of rs) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push(r);
  }
  return out;
}

export class FreeSpaceAllocator {
  private free: Range[];
  private total: number;
  private allocs = new Map<number, Allocation>();

  constructor(ranges: Range[] = []) {
    this.free = normalize(ranges);
    this.total = this.free.reduce((s, r) => s + r.end - r.start, 0);
  }

  /** Independent copy (to try a placement and drop it when it does not fit). */
  clone(): FreeSpaceAllocator {
    const c = new FreeSpaceAllocator(this.free);
    c.total = this.total;
    c.allocs = new Map(this.allocs);
    return c;
  }

  /** Add more free space (e.g. the span of a replaced course). Must not overlap allocations. */
  addRange(r: Range): void {
    for (const a of this.allocs.values()) {
      if (r.start < a.start + a.size && a.start < r.end) throw new AllocError('range overlaps an allocation: ' + a.label);
    }
    const before = this.freeTotal();
    this.free = normalize([...this.free, r]);
    this.total += this.freeTotal() - before;
  }

  private freeTotal(): number { return this.free.reduce((s, r) => s + r.end - r.start, 0); }

  /** Allocate size units aligned to align (first fit, lowest address). Throws AllocError if no room. */
  alloc(size: number, align = 2, label = ''): number {
    const a = this.tryAlloc(size, align, label);
    if (a === undefined) throw new AllocError('out of space: need ' + size + ' (align ' + align + ') for ' + (label || 'allocation') + ', largest free ' + this.largestFree());
    return a;
  }

  tryAlloc(size: number, align = 2, label = ''): number | undefined {
    if (size <= 0 || !Number.isInteger(size)) throw new AllocError('bad size ' + size);
    if (align < 1 || !Number.isInteger(align)) throw new AllocError('bad alignment ' + align);
    for (const r of this.free) {
      const start = Math.ceil(r.start / align) * align;
      if (start + size <= r.end) { this.take(start, size, label, 'alloc'); return start; }
    }
    return undefined;
  }

  /** Claim a fixed range (must lie fully inside free space). */
  reserve(start: number, size: number, label = ''): void {
    const r = this.free.find((f) => start >= f.start && start + size <= f.end);
    if (!r) throw new AllocError('range not free: ' + start + '+' + size + (label ? ' (' + label + ')' : ''));
    this.take(start, size, label, 'reserve');
  }

  private take(start: number, size: number, label: string, kind: Allocation['kind']): void {
    const out: Range[] = [];
    for (const f of this.free) {
      if (start >= f.start && start + size <= f.end) {
        if (f.start < start) out.push({ start: f.start, end: start });
        if (start + size < f.end) out.push({ start: start + size, end: f.end });
      } else out.push(f);
    }
    this.free = out;
    this.allocs.set(start, { start, size, label, kind });
  }

  /** Release an allocation or reservation by its start address. */
  release(start: number): void {
    const a = this.allocs.get(start);
    if (!a) throw new AllocError('no allocation at ' + start);
    this.allocs.delete(start);
    this.free = normalize([...this.free, { start: a.start, end: a.start + a.size }]);
  }

  largestFree(): number { return this.free.reduce((m, r) => Math.max(m, r.end - r.start), 0); }

  report(): UsageReport {
    const free = this.freeTotal();
    return {
      total: this.total, used: this.total - free, free, largestFree: this.largestFree(),
      freeRanges: this.free.map((r) => ({ ...r })),
      allocations: [...this.allocs.values()].sort((a, b) => a.start - b.start),
    };
  }
}

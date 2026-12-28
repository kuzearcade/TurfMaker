/**
 * Central map canvas: draws the hole (cached at native resolution per hole), objects and
 * overlays, and turns pointer input into tool actions on the store.
 */
import type { Course, Hole, HoleObject, Point } from '../core/model/course';
import { isManagedObject } from './objects';
import { TerrainBatch, TerrainCommand, HolePatch, CompositeCommand, type Change } from './commands';
import type { Store, StoreEvent } from './store';
import type { Ports, CatalogueItem } from './ports';
import { UNITS_PER_CELL, cellIndex, inBounds, distanceYards } from './units';
import { paintAt, paintLine, normRect, fillRect, floodFill, hitTest, pasteTerrain, copyRegion, lineCells, brushCells } from './tools-core';
import type { SurfacePainter } from '../core/autotile/editor-adapter';
import { LIMITS } from './limits';
import { shownAt, standsAt } from '../core/course/height';
import { announce } from './dom';
import { cssVar, onSchemeChange } from './color-scheme';
import { stampTexture, isCustomTerrainWord, decodeCustomTerrainWord, holeTextureRefs, type TexturePaintTarget } from '../core/customassets/terrain';
import { ensureTextureSlot, MAX_TEXTURES, paintTextureCells, sameTerrainRegion } from './custom-assets';

interface View { ox: number; oy: number; zoom: number } // zoom = CSS px per cell
interface Cache { canvas: HTMLCanvasElement; w: number; h: number }

type Drag =
  | { kind: 'pan'; sx: number; sy: number; ox: number; oy: number }
  | { kind: 'paint'; batch: TerrainBatch; lx: number; ly: number; value: number; label: string; tex?: { t: TexturePaintTarget; n: number } }
  | { kind: 'surface'; batch: TerrainBatch; lx: number; ly: number; cls: number; label: string; slope?: boolean; tex?: TexturePaintTarget }
  | { kind: 'rect'; ax: number; ay: number; bx: number; by: number }
  | { kind: 'move'; target: Exclude<ReturnType<typeof hitTest>, null>; start: Point; orig: Point; cur: Point }
  | { kind: 'region'; ax: number; ay: number; bx: number; by: number }
  | { kind: 'ruler' }
  | { kind: 'minimap' };

const MIN_ZOOM = 0.25, MAX_ZOOM = 96;

export class Viewport {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private views = new Map<string, View>();
  private caches = new Map<string, Cache>();
  private drag: Drag | null = null;
  private hover: Point | null = null; // map units
  private ruler: { a: Point; b: Point } | null = null;
  private space = false;
  private frame = 0;
  pasting = false;
  /** called with a one-line description of what is under the pointer */
  onHover: (text: string) => void = () => {};
  /** called after the hole bitmap changes (thumbnails, minimap) */
  onBitmapChange: (hole: number) => void = () => {};
  /** called after the view was zoomed or panned (tutorial) */
  onViewChange: () => void = () => {};
  /** backgrounds around the map and of the minimap follow the light/dark scheme (game graphics do not) */
  private mapBg = cssVar('--map-bg', '#111416');
  private miniBg = cssVar('--minimap-bg', '#0b0d0e');

  constructor(private store: Store, private ports: Ports, private host: HTMLElement, private minimap?: HTMLCanvasElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'map-canvas';
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('role', 'application');
    this.canvas.setAttribute('aria-label', 'Hole map. Use the tool buttons or shortcuts; arrow keys pan, plus and minus zoom.');
    host.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(host);
    this.canvas.addEventListener('pointerdown', e => this.down(e));
    this.canvas.addEventListener('pointermove', e => this.move(e));
    this.canvas.addEventListener('pointerup', e => this.up(e));
    this.canvas.addEventListener('pointercancel', () => this.cancel());
    this.canvas.addEventListener('pointerleave', () => { this.hover = null; this.request(); });
    this.canvas.addEventListener('wheel', e => this.wheel(e), { passive: false });
    this.canvas.addEventListener('contextmenu', e => e.preventDefault());
    this.canvas.addEventListener('keydown', e => this.key(e));
    window.addEventListener('keydown', e => { if (e.code === 'Space' && e.target === this.canvas) { this.space = true; e.preventDefault(); } });
    window.addEventListener('keyup', e => { if (e.code === 'Space') this.space = false; });
    if (minimap) this.bindMinimap(minimap);
    store.subscribe(e => this.onStore(e));
    onSchemeChange(() => { this.mapBg = cssVar('--map-bg', '#111416'); this.miniBg = cssVar('--minimap-bg', '#0b0d0e'); this.request(); });
    this.resize();
  }

  // ------------------------------------------------------------ state helpers
  private get hole(): Hole | undefined { return this.store.course?.holes[this.store.holeIndex]; }
  private key_(hi = this.store.holeIndex): string { return (this.store.current?.id ?? '-') + ':' + hi; }
  private get view(): View {
    const k = this.key_();
    let v = this.views.get(k);
    if (!v) { v = this.fitView(); this.views.set(k, v); }
    return v;
  }

  private fitView(): View {
    const h = this.hole; const W = this.host.clientWidth || 800, H = this.host.clientHeight || 600;
    if (!h) return { ox: 0, oy: 0, zoom: 4 };
    const zoom = clamp(Math.min(W / h.width, H / h.height) * 0.92, MIN_ZOOM, MAX_ZOOM);
    return { ox: (W - h.width * zoom) / 2, oy: (H - h.height * zoom) / 2, zoom };
  }
  fit(): void { this.views.set(this.key_(), this.fitView()); this.request(); this.onViewChange(); }
  zoomBy(f: number, cx = this.host.clientWidth / 2, cy = this.host.clientHeight / 2): void {
    const v = this.view; const z = clamp(v.zoom * f, MIN_ZOOM, MAX_ZOOM);
    v.ox = cx - (cx - v.ox) * (z / v.zoom); v.oy = cy - (cy - v.oy) * (z / v.zoom); v.zoom = z;
    this.request(); this.onViewChange();
  }
  panBy(dx: number, dy: number): void { const v = this.view; v.ox += dx; v.oy += dy; this.request(); this.onViewChange(); }
  /** centre the view on a map point (units) */
  centreOn(p: Point): void {
    const v = this.view;
    v.ox = this.host.clientWidth / 2 - (p.x / UNITS_PER_CELL) * v.zoom;
    v.oy = this.host.clientHeight / 2 - (p.y / UNITS_PER_CELL) * v.zoom;
    this.request(); this.onViewChange();
  }

  private toUnits(e: { offsetX: number; offsetY: number }): Point {
    const v = this.view;
    return { x: ((e.offsetX - v.ox) / v.zoom) * UNITS_PER_CELL, y: ((e.offsetY - v.oy) / v.zoom) * UNITS_PER_CELL };
  }
  private toScreen(p: Point): Point { const v = this.view; return { x: v.ox + (p.x / UNITS_PER_CELL) * v.zoom, y: v.oy + (p.y / UNITS_PER_CELL) * v.zoom }; }
  /** client (page) coordinates of the centre of a cell; used by tests and tooltips */
  cellToClient(cx: number, cy: number): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect(); const v = this.view;
    return { x: r.left + v.ox + (cx + 0.5) * v.zoom, y: r.top + v.oy + (cy + 0.5) * v.zoom };
  }
  private cellOf(p: Point): [number, number] { return [Math.floor(p.x / UNITS_PER_CELL), Math.floor(p.y / UNITS_PER_CELL)]; }

  // ------------------------------------------------------------ hole bitmap cache
  private cache(hi = this.store.holeIndex): Cache | undefined {
    const h = this.store.course?.holes[hi]; if (!h) return undefined;
    const k = this.key_(hi); const cs = this.ports.terrain.cellSize;
    let c = this.caches.get(k);
    if (!c || c.w !== h.width || c.h !== h.height) {
      const canvas = document.createElement('canvas');
      canvas.width = h.width * cs; canvas.height = h.height * cs;
      c = { canvas, w: h.width, h: h.height };
      this.caches.set(k, c);
      this.redrawCells(hi, 0, 0, h.width, h.height, c);
    }
    return c;
  }
  private redrawCells(hi: number, x0: number, y0: number, x1: number, y1: number, c = this.caches.get(this.key_(hi))): void {
    const h = this.store.course?.holes[hi]; if (!h || !c) return;
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(h.width, x1); y1 = Math.min(h.height, y1);
    if (x1 <= x0 || y1 <= y0) return;
    const cs = this.ports.terrain.cellSize; const g = c.canvas.getContext('2d')!;
    g.clearRect(x0 * cs, y0 * cs, (x1 - x0) * cs, (y1 - y0) * cs);
    this.ports.terrain.drawCells(g, h, x0, y0, x1, y1, x0 * cs, y0 * cs);
    this.onBitmapChange(hi);
  }
  /** hole bitmap for thumbnails / minimap */
  bitmap(hi: number): HTMLCanvasElement | undefined { return this.cache(hi)?.canvas; }
  invalidateAll(): void { this.caches.clear(); this.request(); }

  /** auto-tiling painter when available and enabled (style applied) */
  private surfacePainter(): SurfacePainter | undefined {
    if (!this.store.autotile) return undefined;
    const sp = this.ports.surfacePainter?.get();
    if (sp) sp.style = this.store.paintStyle;
    return sp;
  }
  /** resync the auto-tiler after edits it did not make (undo/redo, paste, raw words, resize) */
  private resyncPainter(e: StoreEvent): void {
    const sp = this.ports.surfacePainter?.get(); const c = this.store.course; if (!sp || !c) return;
    if (e.kind === 'terrain') { const h = c.holes[e.hole]; if (h) sp.invalidate(h, { x0: e.x0 - 1, y0: e.y0 - 1, x1: e.x1 + 1, y1: e.y1 + 1 }); }
    else if (e.kind === 'hole') { const h = c.holes[e.hole]; if (h) sp.invalidate(h); }
    else if (e.kind === 'all') for (const h of c.holes) sp.invalidate(h);
  }

  private groundOf(theme: string) { const g = this.ports.ground; return g?.enabled ? g.kindOf(theme) : undefined; }

  private onStore(e: StoreEvent): void {
    this.resyncPainter(e);
    if (e.kind === 'terrain') { this.redrawCells(e.hole, e.x0, e.y0, e.x1, e.y1); }
    else if (e.kind === 'hole') { const c = this.caches.get(this.key_(e.hole)); const h = this.store.course?.holes[e.hole]; if (c && h) { if (c.w !== h.width || c.h !== h.height) this.caches.delete(this.key_(e.hole)); else this.redrawCells(e.hole, 0, 0, h.width, h.height, c); } }
    else if (e.kind === 'all' || e.kind === 'tabs') { this.caches.clear(); this.pasting = false; }
    else if (e.kind === 'activeHole') { this.ruler = null; this.pasting = false; }
    this.request();
  }

  // ------------------------------------------------------------ drawing
  private resize(): void {
    const dpr = window.devicePixelRatio || 1;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    this.canvas.width = Math.max(1, Math.round(w * dpr)); this.canvas.height = Math.max(1, Math.round(h * dpr));
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    // resizing clears the canvas: redraw now rather than on the next frame to avoid a blank flash
    if (this.frame) { cancelAnimationFrame(this.frame); this.frame = 0; }
    this.draw();
  }
  request(): void { if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); }); }

  private draw(): void {
    const ctx = this.ctx; const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = this.mapBg; ctx.fillRect(0, 0, this.host.clientWidth, this.host.clientHeight);
    const h = this.hole; const c = this.cache();
    if (!h || !c) { this.drawMinimap(); return; }
    const v = this.view;
    ctx.imageSmoothingEnabled = v.zoom < this.ports.terrain.cellSize;
    ctx.drawImage(c.canvas, v.ox, v.oy, h.width * v.zoom, h.height * v.zoom);
    ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.strokeRect(v.ox - 0.5, v.oy - 0.5, h.width * v.zoom + 1, h.height * v.zoom + 1);
    if (this.store.grid && v.zoom >= 6) this.drawGrid(h, v);
    this.drawBorder(h, v);
    h.mounds.forEach((m, i) => this.drawMound(m, this.isSel('mound', i)));
    const ground = this.groundOf(h.theme);
    h.objects.forEach((o, i) => { if (isManagedObject(o)) return; const s = this.toScreen(shownAt(h.mounds, o)); this.ports.objects.draw(ctx, o, s.x, s.y, v.zoom / UNITS_PER_CELL, this.isSel('object', i), ground); });
    this.drawDistances(h);
    h.pins.forEach((p, i) => this.drawPin(shownAt(h.mounds, p), i, this.isSel('pin', i)));
    if (h.tee.x !== 0 || h.tee.y !== 0) this.drawTee(shownAt(h.mounds, h.tee), this.isSel('tee', 0));
    this.drawSelectionRegion(v);
    this.drawToolPreview(h, v);
    this.drawMinimap();
  }

  private isSel(kind: string, i: number): boolean {
    const s = this.store.selection; if (!s || s.kind !== kind) return false;
    return 'index' in s ? s.index === i : true;
  }

  private drawGrid(h: Hole, v: View): void {
    const ctx = this.ctx; const W = this.host.clientWidth, H = this.host.clientHeight;
    const x0 = Math.max(0, Math.floor(-v.ox / v.zoom)), x1 = Math.min(h.width, Math.ceil((W - v.ox) / v.zoom));
    const y0 = Math.max(0, Math.floor(-v.oy / v.zoom)), y1 = Math.min(h.height, Math.ceil((H - v.oy) / v.zoom));
    ctx.beginPath();
    for (let x = x0; x <= x1; x++) { const sx = Math.round(v.ox + x * v.zoom) + 0.5; ctx.moveTo(sx, v.oy + y0 * v.zoom); ctx.lineTo(sx, v.oy + y1 * v.zoom); }
    for (let y = y0; y <= y1; y++) { const sy = Math.round(v.oy + y * v.zoom) + 0.5; ctx.moveTo(v.ox + x0 * v.zoom, sy); ctx.lineTo(v.ox + x1 * v.zoom, sy); }
    ctx.strokeStyle = 'rgba(0,0,0,0.18)'; ctx.lineWidth = 1; ctx.stroke();
  }

  private drawBorder(h: Hole, v: View): void {
    const b = (LIMITS.borderUnits / UNITS_PER_CELL) * v.zoom; const ctx = this.ctx;
    ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.strokeRect(v.ox + b, v.oy + b, h.width * v.zoom - 2 * b, h.height * v.zoom - 2 * b);
    ctx.setLineDash([]);
  }

  private label(text: string, x: number, y: number): void {
    const ctx = this.ctx; ctx.font = '12px system-ui, sans-serif';
    const w = ctx.measureText(text).width + 8;
    ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(x - w / 2, y - 9, w, 18);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x, y);
  }

  private drawDistances(h: Hole): void {
    if (!h.pins.length || (h.tee.x === 0 && h.tee.y === 0)) return;
    // One line to the selected pin (pin 1 otherwise); the label also gives the range over all pins.
    const ctx = this.ctx; const t = this.toScreen(shownAt(h.mounds, h.tee));
    const sel = this.store.selection;
    const pi = sel && sel.kind === 'pin' && h.pins[sel.index] ? sel.index : 0;
    const p = h.pins[pi]!; const s = this.toScreen(shownAt(h.mounds, p));
    ctx.beginPath(); ctx.moveTo(t.x, t.y); ctx.lineTo(s.x, s.y);
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.setLineDash([6, 4]); ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
    const ds = h.pins.map(q => Math.round(distanceYards(h.tee.x, h.tee.y, q.x, q.y)));
    const lo = Math.min(...ds), hi = Math.max(...ds);
    const text = 'Pin ' + (pi + 1) + ': ' + ds[pi] + ' y' + (lo !== hi ? '  (pins ' + lo + '–' + hi + ' y)' : '');
    this.label(text, (t.x + s.x) / 2, (t.y + s.y) / 2);
  }

  private drawTee(p: Point, sel: boolean): void {
    if (p.x === 0 && p.y === 0) return;
    const s = this.toScreen(p); const ctx = this.ctx;
    ctx.fillStyle = '#fff'; ctx.strokeStyle = sel ? '#ffeb3b' : '#000'; ctx.lineWidth = sel ? 3 : 1.5;
    ctx.fillRect(s.x - 8, s.y - 8, 16, 16); ctx.strokeRect(s.x - 8, s.y - 8, 16, 16);
    ctx.fillStyle = '#000'; ctx.font = 'bold 11px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('T', s.x, s.y + 0.5);
  }
  private drawPin(p: Point, i: number, sel: boolean): void {
    const s = this.toScreen(p); const ctx = this.ctx;
    ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x, s.y - 22); ctx.strokeStyle = '#eee'; ctx.lineWidth = 2; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(s.x, s.y - 22); ctx.lineTo(s.x + 13, s.y - 17); ctx.lineTo(s.x, s.y - 12); ctx.closePath();
    ctx.fillStyle = i === 0 ? '#ff3b3b' : '#ff9800'; ctx.fill();
    ctx.beginPath(); ctx.arc(s.x, s.y, 4, 0, Math.PI * 2); ctx.fillStyle = '#000'; ctx.fill();
    if (sel) { ctx.strokeStyle = '#ffeb3b'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(s.x, s.y, 9, 0, Math.PI * 2); ctx.stroke(); }
    ctx.fillStyle = '#fff'; ctx.font = '10px system-ui'; ctx.textAlign = 'left'; ctx.fillText(String(i + 1), s.x + 3, s.y - 17);
  }
  private drawMound(p: Point, sel: boolean): void {
    const s = this.toScreen(p); const ctx = this.ctx;
    ctx.beginPath(); ctx.moveTo(s.x, s.y - 10); ctx.lineTo(s.x + 10, s.y + 7); ctx.lineTo(s.x - 10, s.y + 7); ctx.closePath();
    ctx.fillStyle = 'rgba(192,128,64,0.85)'; ctx.fill(); ctx.strokeStyle = sel ? '#ffeb3b' : '#000'; ctx.lineWidth = sel ? 3 : 1; ctx.stroke();
  }

  private drawSelectionRegion(v: View): void {
    const s = this.store.selection; if (!s || s.kind !== 'region') return;
    const ctx = this.ctx; ctx.setLineDash([5, 3]); ctx.strokeStyle = '#ffeb3b'; ctx.lineWidth = 1.5;
    ctx.strokeRect(v.ox + s.x0 * v.zoom, v.oy + s.y0 * v.zoom, (s.x1 - s.x0) * v.zoom, (s.y1 - s.y0) * v.zoom); ctx.setLineDash([]);
  }

  private drawToolPreview(h: Hole, v: View): void {
    const ctx = this.ctx; const d = this.drag;
    if (d?.kind === 'rect' || d?.kind === 'region') {
      const r = normRect(d.ax, d.ay, d.bx, d.by);
      ctx.strokeStyle = d.kind === 'rect' ? '#fff' : '#ffeb3b'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
      ctx.strokeRect(v.ox + r.x0 * v.zoom, v.oy + r.y0 * v.zoom, (r.x1 - r.x0) * v.zoom, (r.y1 - r.y0) * v.zoom); ctx.setLineDash([]);
      this.label((r.x1 - r.x0) + ' x ' + (r.y1 - r.y0) + ' cells', v.ox + (r.x0 + r.x1) / 2 * v.zoom, v.oy + r.y0 * v.zoom - 12);
    }
    if (this.ruler) {
      const a = this.toScreen(this.ruler.a), b = this.toScreen(this.ruler.b);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.strokeStyle = '#00e5ff'; ctx.lineWidth = 2; ctx.stroke();
      for (const p of [a, b]) { ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.fillStyle = '#00e5ff'; ctx.fill(); }
      this.label(Math.round(distanceYards(this.ruler.a.x, this.ruler.a.y, this.ruler.b.x, this.ruler.b.y)) + ' yards', (a.x + b.x) / 2, (a.y + b.y) / 2 - 14);
    }
    if (!this.hover || d?.kind === 'pan') return;
    const [cx, cy] = this.cellOf(this.hover);
    const tool = this.store.tool;
    if (this.pasting && this.store.clipboard) {
      const cb = this.store.clipboard;
      ctx.fillStyle = 'rgba(255,235,59,0.18)'; ctx.strokeStyle = '#ffeb3b';
      ctx.fillRect(v.ox + cx * v.zoom, v.oy + cy * v.zoom, cb.w * v.zoom, cb.h * v.zoom);
      ctx.strokeRect(v.ox + cx * v.zoom, v.oy + cy * v.zoom, cb.w * v.zoom, cb.h * v.zoom);
      return;
    }
    if (tool === 'paint' || tool === 'eraser' || tool === 'slope') {
      const n = this.store.brushSize; const r = (n - 1) / 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 1;
      ctx.strokeRect(v.ox + Math.floor(cx - r) * v.zoom, v.oy + Math.floor(cy - r) * v.zoom, n * v.zoom, n * v.zoom);
    } else if (tool === 'fill' || tool === 'eyedropper' || tool === 'rect') {
      if (inBounds(h, cx, cy)) { ctx.strokeStyle = '#fff'; ctx.strokeRect(v.ox + cx * v.zoom, v.oy + cy * v.zoom, v.zoom, v.zoom); }
    } else if (tool === 'object' && this.store.objectBrush) {
      const s = this.toScreen(this.hover);
      ctx.globalAlpha = 0.6;
      const b = this.store.objectBrush;
      if (b.special === 'tee') this.drawTee(this.hover, false);
      else if (b.special === 'pin') this.drawPin(this.hover, h.pins.length, false);
      else if (b.special === 'mound') this.drawMound(this.hover, false);
      else this.ports.objects.draw(ctx, this.objectFromBrush(b, this.hover), s.x, s.y, v.zoom / UNITS_PER_CELL, false, this.groundOf(h.theme));
      ctx.globalAlpha = 1;
    }
  }

  private drawMinimap(): void {
    const m = this.minimap; if (!m) return;
    const g = m.getContext('2d')!; const h = this.hole; const c = this.cache();
    g.fillStyle = this.miniBg; g.fillRect(0, 0, m.width, m.height);
    if (!h || !c) return;
    const s = Math.min(m.width / h.width, m.height / h.height);
    const ox = (m.width - h.width * s) / 2, oy = (m.height - h.height * s) / 2;
    g.imageSmoothingEnabled = true;
    g.drawImage(c.canvas, ox, oy, h.width * s, h.height * s);
    const v = this.view;
    const vx = (-v.ox / v.zoom) * s + ox, vy = (-v.oy / v.zoom) * s + oy;
    g.strokeStyle = '#ffeb3b'; g.lineWidth = 1.5;
    g.strokeRect(vx, vy, (this.host.clientWidth / v.zoom) * s, (this.host.clientHeight / v.zoom) * s);
  }

  private bindMinimap(m: HTMLCanvasElement): void {
    const go = (e: PointerEvent) => {
      const h = this.hole; if (!h) return;
      const s = Math.min(m.width / h.width, m.height / h.height);
      const ox = (m.width - h.width * s) / 2, oy = (m.height - h.height * s) / 2;
      const r = m.getBoundingClientRect();
      const px = (e.clientX - r.left) * (m.width / r.width), py = (e.clientY - r.top) * (m.height / r.height);
      this.centreOn({ x: ((px - ox) / s) * UNITS_PER_CELL, y: ((py - oy) / s) * UNITS_PER_CELL });
    };
    m.addEventListener('pointerdown', e => { m.setPointerCapture(e.pointerId); this.drag = { kind: 'minimap' }; go(e); });
    m.addEventListener('pointermove', e => { if (this.drag?.kind === 'minimap') go(e); });
    m.addEventListener('pointerup', () => { this.drag = null; });
  }

  // ------------------------------------------------------------ input
  private objectFromBrush(b: CatalogueItem, p: Point): HoleObject {
    const o: HoleObject = { asset: b.id, flags: b.objectFlags ?? 0, x: Math.round(p.x), y: Math.round(p.y) };
    if (b.objectType !== undefined) o.type = b.objectType;
    return o;
  }

  private down(e: PointerEvent): void {
    this.canvas.focus();
    const h = this.hole; if (!h) return;
    this.canvas.setPointerCapture(e.pointerId);
    const p = this.toUnits(e); const [cx, cy] = this.cellOf(p);
    const tool = this.store.tool;
    if (e.button === 1 || e.button === 2 || this.space || tool === 'pan') {
      this.drag = { kind: 'pan', sx: e.offsetX, sy: e.offsetY, ox: this.view.ox, oy: this.view.oy }; this.canvas.style.cursor = 'grabbing'; return;
    }
    if (e.button !== 0) return;
    if (this.pasting && this.store.clipboard) { this.paste(cx, cy); return; }
    switch (tool) {
      case 'slope': {
        const sp = this.surfacePainter();
        if (!sp) { announce(this.ports.surfacePainter ? 'Auto-tiling is still loading (or switched off); the slope brush needs it.' : 'The slope brush needs the auto-tiling data from your ROM.'); return; }
        const batch = new TerrainBatch(this.store.holeIndex, h);
        this.drag = { kind: 'surface', batch, lx: cx, ly: cy, cls: -1, label: 'Green slope', slope: true };
        this.surfaceDab(sp, batch, h, cx, cy, -1, true);
        break;
      }
      case 'paint': case 'eraser': {
        const sp = this.surfacePainter();
        const cls = tool === 'eraser' ? 5 : this.store.brush?.surface;
        const tex = tool === 'eraser' ? undefined : this.texTarget();
        if (tex === null) return;
        if (sp && cls !== undefined) {
          const batch = new TerrainBatch(this.store.holeIndex, h);
          if (tex && !this.texReady(h, tex)) return;
          this.drag = { kind: 'surface', batch, lx: cx, ly: cy, cls, label: tool === 'eraser' ? 'Erase' : 'Paint ' + (this.store.brush?.name ?? ''), ...(tex ? { tex } : {}) };
          this.surfaceDab(sp, batch, h, cx, cy, cls, false, tex);
          break;
        }
        if (tex) {
          // automatic edges off: the brushed cells become texture cells directly
          const batch = new TerrainBatch(this.store.holeIndex, h);
          const n = this.texSlot(h, tex); if (n === undefined) return;
          const td = { t: tex, n };
          this.drag = { kind: 'paint', batch, lx: cx, ly: cy, value: 0, label: 'Paint ' + (this.store.brush?.name ?? ''), tex: td };
          this.texDab(batch, h, [[cx, cy]], td);
          break;
        }
        const value = tool === 'eraser' ? this.ports.catalogue.eraseWord : this.store.brush?.terrainWord;
        if (value === undefined) { announce('Choose a terrain brush first.'); return; }
        const batch = new TerrainBatch(this.store.holeIndex, h);
        paintAt(batch, h, cx, cy, this.store.brushSize, value);
        this.drag = { kind: 'paint', batch, lx: cx, ly: cy, value, label: tool === 'eraser' ? 'Erase' : 'Paint ' + (this.store.brush?.name ?? '') };
        this.redrawCells(this.store.holeIndex, cx - this.store.brushSize, cy - this.store.brushSize, cx + this.store.brushSize + 1, cy + this.store.brushSize + 1);
        break;
      }
      case 'rect': this.drag = { kind: 'rect', ax: cx, ay: cy, bx: cx, by: cy }; break;
      case 'fill': {
        const sp = this.surfacePainter(); const cls = this.store.brush?.surface;
        const tex = this.texTarget();
        if (tex === null) return;
        if (tex && !sp) {
          // automatic edges off: the connected area of the clicked terrain becomes the texture
          if (!inBounds(h, cx, cy)) return;
          const batch = new TerrainBatch(this.store.holeIndex, h);
          const n = this.texSlot(h, tex); if (n === undefined) return;
          paintTextureCells(h, sameTerrainRegion(h, cx, cy), tex, n, (k, v) => { batch.set(k, v); });
          const changed = batch.size;
          this.commitBatch(batch, 'Fill');
          if (changed) announce('Filled ' + changed + ' cells.');
          break;
        }
        if (sp && cls !== undefined) {
          if (!inBounds(h, cx, cy)) return;
          const batch = new TerrainBatch(this.store.holeIndex, h);
          if (tex && !this.texReady(h, tex)) return;
          sp.fill(h, cx, cy, cls, (k, v) => { batch.set(k, v); });
          if (tex) {
            const region = this.surfaceRegion(h, cx, cy, tex.surface);
            this.stamp(sp, batch, h, { x0: 0, y0: 0, x1: h.width, y1: h.height }, tex, (x, y) => region.has(y * h.width + x));
          }
          const n = batch.size;
          this.commitBatch(batch, 'Fill');
          if (n) announce('Filled; ' + n + ' cells changed.');
          break;
        }
        const value = this.store.brush?.terrainWord;
        if (value === undefined) { announce('Choose a terrain brush first.'); return; }
        const batch = new TerrainBatch(this.store.holeIndex, h);
        const n = floodFill(batch, h, cx, cy, value);
        this.commitBatch(batch, 'Fill');
        if (n) announce('Filled ' + n + ' cells.');
        break;
      }
      case 'eyedropper': {
        if (!inBounds(h, cx, cy)) return;
        const w = h.terrain[cellIndex(h, cx, cy)]!;
        if (isCustomTerrainWord(w)) {
          const ref = holeTextureRefs(h.extra).get(decodeCustomTerrainWord(w).n);
          const item = ref ? this.ports.catalogue.byId(ref) : undefined;
          if (item) { this.store.brush = item; this.store.setTool('paint'); announce('Picked ' + item.name + '.'); break; }
        }
        const b = this.ports.catalogue.brushForTerrain(w) ?? { id: 'game:terrain/raw-' + w.toString(16), name: 'Terrain 0x' + w.toString(16), group: 'terrain', source: 'shared', terrainWord: w } as CatalogueItem;
        this.store.brush = b; this.store.setTool('paint');
        announce('Picked ' + b.name + '.');
        break;
      }
      case 'select': {
        const hit = hitTest(h, p.x, p.y, 10 * UNITS_PER_CELL / this.view.zoom, o => Math.max(this.ports.objects.hitRadius(o), 8 * UNITS_PER_CELL / this.view.zoom));
        if (hit) {
          this.store.setSelection(hit);
          const orig = this.pointOf(h, hit);
          this.drag = { kind: 'move', target: hit, start: p, orig: { ...orig }, cur: { ...orig } };
        } else {
          this.drag = { kind: 'region', ax: cx, ay: cy, bx: cx, by: cy };
        }
        break;
      }
      case 'object': this.place(h, p); break;
      case 'ruler': this.ruler = { a: p, b: p }; this.drag = { kind: 'ruler' }; break;
    }
    this.request();
  }

  private move(e: PointerEvent): void {
    const p = this.toUnits(e); this.hover = p;
    const d = this.drag; const h = this.hole;
    if (d && h) {
      const [cx, cy] = this.cellOf(p);
      if (d.kind === 'pan') { const v = this.view; v.ox = d.ox + e.offsetX - d.sx; v.oy = d.oy + e.offsetY - d.sy; this.onViewChange(); }
      else if (d.kind === 'surface') {
        if (cx !== d.lx || cy !== d.ly) {
          const sp = this.surfacePainter();
          if (sp) {
            // dab along the line, spaced about half a brush apart so fast strokes stay smooth but cheap
            const step = Math.max(1, Math.floor(this.store.brushSize / 2));
            const pts = lineCells(d.lx, d.ly, cx, cy);
            for (let i = step; i < pts.length; i += step) this.surfaceDab(sp, d.batch, h, pts[i]![0], pts[i]![1], d.cls, !!d.slope, d.tex);
            if ((pts.length - 1) % step) this.surfaceDab(sp, d.batch, h, cx, cy, d.cls, !!d.slope, d.tex);
          }
          d.lx = cx; d.ly = cy;
        }
      }
      else if (d.kind === 'paint') {
        if (cx !== d.lx || cy !== d.ly) {
          if (d.tex) this.texDab(d.batch, h, lineCells(d.lx, d.ly, cx, cy), d.tex);
          else paintLine(d.batch, h, d.lx, d.ly, cx, cy, this.store.brushSize, d.value);
          const n = this.store.brushSize + 1;
          this.redrawCells(this.store.holeIndex, Math.min(d.lx, cx) - n, Math.min(d.ly, cy) - n, Math.max(d.lx, cx) + n + 1, Math.max(d.ly, cy) + n + 1);
          d.lx = cx; d.ly = cy;
        }
      } else if (d.kind === 'rect' || d.kind === 'region') { d.bx = clamp(cx, 0, h.width - 1); d.by = clamp(cy, 0, h.height - 1); }
      else if (d.kind === 'move') {
        d.cur = { x: Math.round(d.orig.x + p.x - d.start.x), y: Math.round(d.orig.y + p.y - d.start.y) };
        this.setPoint(h, d.target, d.cur);
      } else if (d.kind === 'ruler' && this.ruler) this.ruler.b = p;
    }
    this.describe(h, p);
    this.request();
  }

  private up(e: PointerEvent): void {
    const d = this.drag; const h = this.hole; this.drag = null; this.canvas.style.cursor = '';
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    if (!d || !h) return;
    if (d.kind === 'paint' || d.kind === 'surface') this.commitBatch(d.batch, d.label);
    else if (d.kind === 'rect') {
      const value = this.store.brush?.terrainWord;
      const sp = this.surfacePainter(); const cls = this.store.brush?.surface;
      if (sp && cls !== undefined) {
        const r = normRect(d.ax, d.ay, d.bx, d.by); const b = new TerrainBatch(this.store.holeIndex, h);
        const cells: [number, number][] = [];
        for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) if (inBounds(h, x, y)) cells.push([x, y]);
        const tex = this.texTarget();
        if (tex !== null && (!tex || this.texReady(h, tex))) {
          sp.cells(h, cells, cls, (k, v) => { b.set(k, v); });
          if (tex) this.stamp(sp, b, h, r, tex);
        }
        this.commitBatch(b, 'Rectangle');
      }
      else if (this.texTarget()) {
        // automatic edges off: the rectangle becomes texture cells
        const tex = this.texTarget()!; const r = normRect(d.ax, d.ay, d.bx, d.by); const b = new TerrainBatch(this.store.holeIndex, h);
        const n = this.texSlot(h, tex);
        if (n !== undefined) {
          const cells: [number, number][] = [];
          for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) cells.push([x, y]);
          paintTextureCells(h, cells, tex, n, (k, v) => { b.set(k, v); });
        }
        this.commitBatch(b, 'Rectangle');
      }
      else if (value === undefined) { announce('Choose a terrain brush first.'); }
      else { const r = normRect(d.ax, d.ay, d.bx, d.by); const b = new TerrainBatch(this.store.holeIndex, h); fillRect(b, h, r.x0, r.y0, r.x1, r.y1, value); this.commitBatch(b, 'Rectangle'); }
    } else if (d.kind === 'region') {
      const r = normRect(d.ax, d.ay, d.bx, d.by);
      this.store.setSelection(r.x1 - r.x0 > 1 || r.y1 - r.y0 > 1 ? { kind: 'region', ...r } : null);
    } else if (d.kind === 'move') {
      if (d.cur.x !== d.orig.x || d.cur.y !== d.orig.y) {
        this.setPoint(h, d.target, d.orig);
        this.store.exec(this.patchPoint(h, d.target, d.cur, 'Move'));
      }
    }
    this.request();
  }

  private cancel(): void {
    const d = this.drag; const h = this.hole; this.drag = null;
    if (d?.kind === 'paint' || d?.kind === 'surface') this.commitBatch(d.batch, d.label);
    if (d?.kind === 'move' && h) this.setPoint(h, d.target, d.orig);
    this.request();
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    if (e.ctrlKey || !e.shiftKey) this.zoomBy(Math.exp(-e.deltaY * 0.0015), e.offsetX, e.offsetY);
    else this.panBy(-e.deltaX, -e.deltaY);
  }

  private key(e: KeyboardEvent): void {
    const step = e.shiftKey ? 200 : 50;
    if (e.key === 'ArrowLeft') this.panBy(step, 0);
    else if (e.key === 'ArrowRight') this.panBy(-step, 0);
    else if (e.key === 'ArrowUp') this.panBy(0, step);
    else if (e.key === 'ArrowDown') this.panBy(0, -step);
    else return;
    e.preventDefault();
  }

  // ------------------------------------------------------------ edits
  /** one auto-tiled dab (surface class, or the green slope brush when slope is set); redraws what changed */
  private surfaceDab(sp: SurfacePainter, batch: TerrainBatch, h: Hole, cx: number, cy: number, cls: number, slope: boolean, tex?: TexturePaintTarget): void {
    const size = this.store.brushSize;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const write = (k: number, v: number) => {
      if (!batch.set(k, v)) return;
      const x = k % h.width, y = (k - x) / h.width;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    };
    if (slope) sp.slope(h, cx + 0.5, cy + 0.5, Math.max(0.5, size / 2), this.store.slopeDir, this.store.slopeStrength, write);
    else sp.dab(h, cx + 0.5, cy + 0.5, Math.max(0.5, size / 2), cls, write);
    if (x1 >= x0) this.redrawCells(this.store.holeIndex, x0, y0, x1 + 1, y1 + 1);
    if (tex && !slope) {
      const r = Math.max(0.5, size / 2), rr = r * r;
      const box = { x0: Math.floor(cx - r - 1), y0: Math.floor(cy - r - 1), x1: Math.ceil(cx + r + 2), y1: Math.ceil(cy + r + 2) };
      this.stamp(sp, batch, h, box, tex, (x, y) => (x - cx) * (x - cx) + (y - cy) * (y - cy) <= rr);
    }
  }

  // ------------------------------------------------------------ custom terrain textures
  /** texture paint target of the current brush: undefined = not a texture brush, null = texture unusable (announced) */
  private texTarget(): TexturePaintTarget | undefined | null {
    const b = this.store.brush;
    if (!b || b.group !== 'terrain' || (b.source !== 'custom' && b.source !== 'pack') || b.surface === undefined) return undefined;
    const g = this.ports.textures?.geometry(b.id);
    if (!g) { announce('The picture of texture "' + b.name + '" could not be read.'); return null; }
    return { ref: b.id, surface: b.surface, geometry: g };
  }
  /** texture slot for direct painting (automatic edges off); announces when the hole is full */
  private texSlot(h: Hole, tex: TexturePaintTarget): number | undefined {
    const n = ensureTextureSlot(h, tex.ref);
    if (n === undefined) announce('This hole already uses ' + MAX_TEXTURES + ' custom textures, the most one hole can have. Paint over one of them (or erase it) first.');
    return n;
  }
  /** direct texture brush dabs (automatic edges off) at the given centres; redraws what changed */
  private texDab(batch: TerrainBatch, h: Hole, centres: Iterable<readonly [number, number]>, td: { t: TexturePaintTarget; n: number }): void {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [cx, cy] of centres) paintTextureCells(h, brushCells(cx, cy, this.store.brushSize), td.t, td.n, (k, v) => {
      if (!batch.set(k, v)) return;
      const x = k % h.width, y = (k - x) / h.width;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    });
    if (x1 >= x0) this.redrawCells(this.store.holeIndex, x0, y0, x1 + 1, y1 + 1);
  }
  /** makes sure the hole has a texture slot for it (max 8 per hole); announces when full */
  private texReady(h: Hole, tex: TexturePaintTarget): boolean {
    if (!this.ports.surfacePainter?.tileset?.()) { announce('Custom textures need the automatic edges data, which is still loading.'); return false; }
    if (ensureTextureSlot(h, tex.ref) !== undefined) return true;
    announce('This hole already uses ' + MAX_TEXTURES + ' custom textures, the most one hole can have. Paint over one of them (or erase it) first.');
    return false;
  }
  private stamp(sp: SurfacePainter, batch: TerrainBatch, h: Hole, box: { x0: number; y0: number; x1: number; y1: number }, tex: TexturePaintTarget, inside?: (x: number, y: number) => boolean): void {
    const ts = this.ports.surfacePainter?.tileset?.(); if (!ts) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    try {
      stampTexture(ts, h, box, tex, (k, v) => {
        if (!batch.set(k, v)) return;
        const x = k % h.width, y = (k - x) / h.width;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }, inside);
    } catch (e) { announce((e as Error).message); return; }
    if (x1 >= x0) { sp.invalidate(h, { x0: x0 - 1, y0: y0 - 1, x1: x1 + 2, y1: y1 + 2 }); this.redrawCells(this.store.holeIndex, x0, y0, x1 + 1, y1 + 1); }
  }
  /** 4-connected cells of a plain surface fill (or texture of it) around a cell */
  private surfaceRegion(h: Hole, sx: number, sy: number, surface: number): Set<number> {
    const ts = this.ports.surfacePainter?.tileset?.(); const out = new Set<number>(); if (!ts) return out;
    const ok = (k: number) => { const i = ts.index(h.terrain[k]!); return i >= 0 && ts.surfA[i] === surface && ts.surfB[i] === surface; };
    const start = sy * h.width + sx; if (!ok(start)) return out;
    const stack = [start]; out.add(start);
    while (stack.length) {
      const k = stack.pop()!; const x = k % h.width, y = (k - x) / h.width;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
        if (nx < 0 || ny < 0 || nx >= h.width || ny >= h.height) continue;
        const n = ny * h.width + nx; if (!out.has(n) && ok(n)) { out.add(n); stack.push(n); }
      }
    }
    return out;
  }

  private commitBatch(batch: TerrainBatch, label: string): void {
    const cmd = batch.finish(label); if (!cmd) return;
    const ch = boundsChange(cmd, this.store.course);
    this.store.pushApplied(cmd, ch);
  }

  private pointOf(h: Hole, t: NonNullable<ReturnType<typeof hitTest>>): Point {
    if (t.kind === 'tee') return h.tee;
    if (t.kind === 'pin') return h.pins[t.index]!;
    if (t.kind === 'mound') return h.mounds[t.index]!;
    const o = h.objects[t.index]!; return { x: o.x, y: o.y };
  }
  private setPoint(h: Hole, t: NonNullable<ReturnType<typeof hitTest>>, p: Point): void {
    if (t.kind === 'tee') h.tee = { ...p };
    else if (t.kind === 'pin') h.pins[t.index] = { ...p };
    else if (t.kind === 'mound') h.mounds[t.index] = { ...p };
    else { const o = h.objects[t.index]!; o.x = p.x; o.y = p.y; }
  }
  private patchPoint(h: Hole, t: NonNullable<ReturnType<typeof hitTest>>, p: Point, label: string): HolePatch {
    const c = this.store.course!; const hi = this.store.holeIndex;
    if (t.kind === 'tee') return new HolePatch(label + ' tee', hi, c, { tee: { ...p } });
    if (t.kind === 'pin') { const pins = h.pins.map(q => ({ ...q })); pins[t.index] = { ...p }; return new HolePatch(label + ' pin', hi, c, { pins }); }
    if (t.kind === 'mound') { const mounds = h.mounds.map(q => ({ ...q })); mounds[t.index] = { ...p }; return new HolePatch(label + ' mound', hi, c, { mounds }); }
    const objects = h.objects.map(o => ({ ...o })); objects[t.index] = { ...objects[t.index]!, x: p.x, y: p.y };
    return new HolePatch(label + ' object', hi, c, { objects });
  }

  private place(h: Hole, p: Point): void {
    const b = this.store.objectBrush; const c = this.store.course!; const hi = this.store.holeIndex;
    if (!b) { announce('Choose an object first.'); return; }
    // on raised ground the thing stands a little lower on the map than where the game shows it
    const at = { x: Math.round(p.x), y: Math.round(p.y) };
    const q = b.special === 'mound' ? at : standsAt(h.mounds, at);
    if (q.x < 0 || q.y < 0 || q.x >= h.width * UNITS_PER_CELL || q.y >= h.height * UNITS_PER_CELL) return;
    if (b.special === 'tee') { this.store.exec(new HolePatch('Place tee', hi, c, { tee: q })); this.store.setSelection({ kind: 'tee' }); }
    else if (b.special === 'pin') {
      if (h.pins.length >= LIMITS.maxPins) { announce('A hole can have at most ' + LIMITS.maxPins + ' pin positions.'); return; }
      this.store.exec(new HolePatch('Add pin', hi, c, { pins: [...h.pins, q] })); this.store.setSelection({ kind: 'pin', index: h.pins.length - 1 });
    } else if (b.special === 'mound') {
      if (h.mounds.length >= LIMITS.maxMounds) { announce('A hole can have at most ' + LIMITS.maxMounds + ' mounds.'); return; }
      this.store.exec(new HolePatch('Add mound', hi, c, { mounds: [...h.mounds, q] })); this.store.setSelection({ kind: 'mound', index: h.mounds.length - 1 });
    } else {
      this.store.exec(new HolePatch('Place ' + b.name, hi, c, { objects: [...h.objects, this.objectFromBrush(b, q)] }));
      this.store.setSelection({ kind: 'object', index: h.objects.length - 1 });
    }
  }

  /** copy the selected region (or nothing) to the clipboard */
  copySelection(): boolean {
    const h = this.hole; const s = this.store.selection;
    if (!h || !s || s.kind !== 'region') return false;
    this.store.clipboard = copyRegion(h, s); announce('Copied ' + (s.x1 - s.x0) + ' x ' + (s.y1 - s.y0) + ' cells.');
    return true;
  }
  startPaste(): void { if (this.store.clipboard) { this.pasting = true; announce('Click to paste. Press Escape to cancel.'); this.request(); } }
  cancelTransient(): void { this.pasting = false; this.ruler = null; this.drag = null; this.request(); }

  private paste(cx: number, cy: number): void {
    const h = this.hole!; const cb = this.store.clipboard!; const hi = this.store.holeIndex; const c = this.store.course!;
    const batch = new TerrainBatch(hi, h);
    const objs = pasteTerrain(batch, h, cb, cx, cy);
    const tcmd = batch.finish('Paste');
    const parts = [];
    if (tcmd) parts.push(tcmd);
    if (objs.length) {
      // terrain is already applied by the batch; object patch is applied by exec below
      if (tcmd) tcmd.revert(c);
      parts.push(new HolePatch('Paste objects', hi, c, { objects: [...h.objects, ...objs] }));
      this.store.exec(new CompositeCommand('Paste', parts));
    } else if (tcmd) this.store.pushApplied(tcmd, boundsChange(tcmd, c));
    this.pasting = false;
  }

  private describe(h: Hole | undefined, p: Point): void {
    if (!h) { this.onHover(''); return; }
    const [cx, cy] = this.cellOf(p);
    if (!inBounds(h, cx, cy)) { this.onHover(''); return; }
    const w = h.terrain[cellIndex(h, cx, cy)]!;
    let name: string;
    if (isCustomTerrainWord(w)) {
      const ref = holeTextureRefs(h.extra).get(decodeCustomTerrainWord(w).n);
      name = 'texture ' + ((ref && this.ports.catalogue.byId(ref)?.name) ?? ref ?? '(missing)');
    } else name = this.ports.catalogue.brushForTerrain(w)?.name ?? ('terrain 0x' + w.toString(16));
    let s = 'Cell ' + cx + ', ' + cy + ' · ' + name;
    if (!(h.tee.x === 0 && h.tee.y === 0)) s += ' · ' + Math.round(distanceYards(h.tee.x, h.tee.y, p.x, p.y)) + ' y from tee';
    if (h.pins[0]) s += ' · ' + Math.round(distanceYards(p.x, p.y, h.pins[0].x, h.pins[0].y)) + ' y to pin';
    this.onHover(s);
  }
}

function boundsChange(cmd: TerrainCommand, course: Course | undefined): Change {
  // values are already written; re-applying is a no-op that reports the changed bounding box
  return course ? cmd.apply(course) : { kind: 'hole', hole: cmd.hole };
}

function clamp(v: number, a: number, b: number): number { return Math.max(a, Math.min(b, v)); }

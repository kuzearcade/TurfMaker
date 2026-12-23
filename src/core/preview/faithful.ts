/**
 * Faithful behind-the-golfer view: runs the game's own hole-screen builders, object actors and
 * sprite-list code from the user's program ROM in a small 68000 interpreter (machine.ts,
 * gameview.ts), then draws the resulting sprite RAM line by line with the raster changes the
 * game makes mid-frame (lspc.ts). Nothing of the game is stored here; every byte comes from
 * the user's ROM at runtime. See docs/format/preview.md.
 */
import type { P1Image } from '../rom/p1';
import type { SpriteTiles } from '../gfx/sprite-tile';
import type { Hole as CoreHole } from '../course/types';
import { createImage, type RgbaImage } from '../gfx/image';
import { ViewMachine } from './machine';
import { buildGameView, type GameViewState } from './gameview';
import { drawVramRaster, mameColor } from './lspc';

export interface FaithfulViewRequest {
  /** course slot the hole is shown in (backdrop, palettes, tree type): 0 USA .. 3 Australia */
  course: number;
  /** hole number 1..18 (default 1) */
  holeNumber?: number;
  /** ball position, map units */
  ball: { x: number; y: number };
  /**
   * Point the game built the view toward (it aims at the pin when the ball comes to rest).
   * Default: the aim direction.
   */
  target?: { x: number; y: number };
  /**
   * Current aim, radians clockwise from up the map (-y), as Round.aim. When it differs from the
   * target direction the turn is replayed the way the game does it (ground sheared, not rebuilt).
   */
  aim?: number;
  /** pin position, map units */
  pin: { x: number; y: number };
  /** lie surface code (4 tee, 0 fairway, 1 rough, 3 green, ...); default: tee when on the tee */
  lie?: number;
  /** water-crossing band (map-unit y range) */
  band?: { yLo: number; yHi: number } | null;
  /** address of the hole block in this renderer's P-ROM image (export-patched preview image) */
  holeAddr?: number;
}

export const SCREEN_W = 320, SCREEN_H = 224;

export class FaithfulViewRenderer {
  private machine: ViewMachine;
  private colours = new Map<number, [number, number, number]>();
  last: GameViewState | null = null;

  constructor(readonly p1: P1Image, readonly tiles: SpriteTiles) {
    this.machine = new ViewMachine(p1);
  }

  private colour(w: number): [number, number, number] {
    let c = this.colours.get(w);
    if (!c) { c = mameColor(w); this.colours.set(w, c); }
    return c;
  }

  /** Render the view (320x224, the game's resolution). Throws if the game code fails. */
  render(hole: CoreHole, req: FaithfulViewRequest): RgbaImage {
    const aim = req.aim ?? 0;
    const target = req.target ?? { x: req.ball.x + Math.sin(aim) * 1024, y: req.ball.y - Math.cos(aim) * 1024 };
    const viewAngle = req.aim === undefined ? undefined : Math.round((req.aim / (2 * Math.PI)) * 4096) & 0xfff;
    const st = buildGameView(this.p1, {
      course: req.course & 3, hole: req.holeNumber ?? 1, data: hole, ball: req.ball, target, pin: req.pin,
      lie: req.lie, band: req.band ?? undefined, viewAngle, holeAddr: req.holeAddr,
    }, { machine: this.machine });
    this.last = st;
    const pal = st.pal;
    const img = createImage(SCREEN_W, SCREEN_H, this.colour(pal[0xff * 16 + 15]!));
    drawVramRaster(img, st.vram, st.writes, this.tiles, (p, i) => this.colour(pal[p * 16 + i]!));
    // the chip blanks the leftmost and rightmost 8 columns
    for (let y = 0; y < SCREEN_H; y++) for (const x0 of [0, SCREEN_W - 8]) for (let x = x0; x < x0 + 8; x++) {
      const o = (y * SCREEN_W + x) * 4; img.data[o] = 0; img.data[o + 1] = 0; img.data[o + 2] = 0; img.data[o + 3] = 255;
    }
    return img;
  }
}

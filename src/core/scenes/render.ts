/**
 * The three scene pictures of a slot as the game draws them, read back from a program ROM and its sprite tiles
 * (previews only). Works for custom pictures and for the user's own originals.
 */
import type { P1Image } from '../rom/p1';
import { createImage, type RgbaImage } from '../gfx/image';
import type { RGB } from '../gfx/neocolor';
import type { SpriteTiles } from '../gfx/sprite-tile';
import { parseFrame } from '../gfx/frame';
import { readPaletteRequestList } from '../gfx/palette';
import { storedPaletteRgb } from '../identity/thumbnail';
import { SCENERY_MAPS, SCENERY_PALETTES } from '../identity/tables';
import { installedPictureHook, originalSecondLayers } from '../patches/australia-picture';
import { HOUSE_FRAMES, HOUSE_PALETTES, HOUSE_TREE_PALETTES, LAWN_RECORD, POSE_LAWN_LIST, POSE_LISTS } from '../themes-custom/ground-house';
import { SCENE_SIZES, type SceneKey } from './model';
import { SCORECARD_BACK, SCORECARD_FRONT, SCORECARD_LISTS, SCORECARD_ROWS } from './scorecard';
import { cellTile, CLUB_MAPS, REACTION_MAPS } from './reclaim';
import type { ScenePictureReport } from './apply';

const CLUB_LISTS = 0x78b50, HOUSE_TREES = 0x78bb8;
/** Place of the house and trees inside the clubhouse window. */
const HOUSE_X = 0xe8, HOUSE_Y = 101, LAWN_X = 0xa0, LAWN_Y = 104;

type Palettes = Map<number, RGB[]>;

function loadList(p1: P1Image, list: number, into: Palettes = new Map()): Palettes {
  for (const { slot, bank } of readPaletteRequestList(p1, list, 64)) into.set(slot, storedPaletteRgb(p1, bank));
  return into;
}

function drawTile(img: RgbaImage, px: Uint8Array, pal: RGB[] | undefined, x0: number, y0: number, flip = 0): void {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const v = px[(flip & 2 ? 15 - y : y) * 16 + (flip & 1 ? 15 - x : x)]!, X = x0 + x, Y = y0 + y;
    if (!v || X < 0 || Y < 0 || X >= img.width || Y >= img.height) continue;
    const c = pal?.[v] ?? [255, 0, 255];
    img.data.set([c[0]!, c[1]!, c[2]!, 255], (Y * img.width + X) * 4);
  }
}

/** Draw a cell map (rows per column in the ROM = stride) with its first row at y = -16 * firstRow. */
function drawMap(img: RgbaImage, p1: P1Image, tiles: SpriteTiles, map: number, stride: number, firstRow: number, pals: Palettes): void {
  for (let c = 0; c < img.width / 16; c++) for (let r = 0; r < stride; r++) {
    const a = map + 4 * (c * stride + r), at = p1.u16(a + 2);
    drawTile(img, tiles.get(cellTile(p1, a)), pals.get(at >> 8), c * 16, (r - firstRow) * 16, at & 3);
  }
}

function drawFrame(img: RgbaImage, p1: P1Image, tiles: SpriteTiles, frame: number, bank: number, x: number, y: number): void {
  const pal = storedPaletteRgb(p1, bank);
  for (const p of parseFrame(p1, frame).parts) for (let c = 0; c < p.columns; c++) for (let r = 0; r < p.rows; r++)
    drawTile(img, tiles.get(p.tiles[c * p.rows + r]!), pal, x + p.x + 16 * c, y - p.y + 16 * r);
}

/** custom: the export's report entry when the slot has a picture of its own for this scene. */
export function renderScene(p1: P1Image, tiles: SpriteTiles, slot: number, key: SceneKey, custom?: ScenePictureReport): RgbaImage {
  const img = createImage(SCENE_SIZES[key].width, SCENE_SIZES[key].height, [0, 0, 0]);
  if (custom) { drawMap(img, p1, tiles, custom.map, custom.rows, custom.firstRow, loadList(p1, custom.list)); return img; }
  if (key === 'scene/scorecard') {
    const pals = loadList(p1, p1.u32(SCORECARD_LISTS + 4 * slot));
    for (const t of [SCORECARD_BACK, SCORECARD_FRONT]) drawMap(img, p1, tiles, p1.u32(t + 4 * slot), SCORECARD_ROWS, 1, pals);
  } else if (key === 'scene/intro') {
    const pals = loadList(p1, p1.u32(SCENERY_PALETTES + 4 * slot)), hook = installedPictureHook(p1);
    const second = hook !== undefined ? p1.u32(hook - 16 + 4 * slot) : originalSecondLayers(p1)[slot]!;
    // the game draws the slot's own map first and the second layer over it
    for (const map of [p1.u32(SCENERY_MAPS + 4 * slot), second]) if (map) drawMap(img, p1, tiles, map, 16, 1, pals);
  } else if (key === 'scene/clubhouse') {
    drawMap(img, p1, tiles, p1.u32(CLUB_MAPS + 4 * slot), 6, 0, loadList(p1, p1.u32(CLUB_LISTS + 4 * slot)));
    drawFrame(img, p1, tiles, p1.u32(LAWN_RECORD), p1.u16(LAWN_RECORD + 10), LAWN_X, LAWN_Y);
    drawFrame(img, p1, tiles, p1.u32(HOUSE_TREES + 4 * slot), p1.u16(HOUSE_TREE_PALETTES + 2 * slot), HOUSE_X, HOUSE_Y);
    drawFrame(img, p1, tiles, p1.u32(HOUSE_FRAMES + 4 * slot), p1.u16(HOUSE_PALETTES + 2 * slot), HOUSE_X, HOUSE_Y);
  } else {
    drawMap(img, p1, tiles, p1.u32(REACTION_MAPS + 4 * slot), 16, 1, loadList(p1, POSE_LAWN_LIST, loadList(p1, p1.u32(POSE_LISTS + 4 * slot))));
  }
  return img;
}

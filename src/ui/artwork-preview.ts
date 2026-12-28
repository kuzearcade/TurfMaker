/**
 * Artwork preview: runs the export itself (src/core/pipeline buildExport, no zip) for one slot on a
 * scratch copy of the ROM set, so holes (3D lists included), themes and the names/artwork writer
 * see exactly what a build sees, and renders every written picture back from the new tiles, palette and
 * frame record, so the preview shows what the hardware will show. No DOM access.
 */
import type { Course } from '../core/model/course';
import { RomSet } from '../core/rom/romset';
import { buildExport as pipelineBuild, collectAssets, courseSlotTheme } from '../core/pipeline';
import { SCENE_KEYS, isSceneKey, type SceneKey } from '../core/scenes/model';
import { renderScene } from '../core/scenes/render';
import { storedPaletteRgb, type IdentityReport, type PictureReport } from '../core/identity';
import { parseFrame, renderFrame, SpriteTiles, type RgbaImage } from '../core/gfx';
import { usedAssets, missingAssetIssues } from './export-build';
import { rememberIdentityReport } from './export-integration';

export interface PicturePreview { key: string; image: RgbaImage; info: Pick<PictureReport, 'tiles'> & Partial<PictureReport>; /** a scene that shows the game's own picture */ original?: boolean; /** where a picture the export made by itself comes from */ note?: string }
export interface ArtworkPreview { slot: number; report?: IdentityReport; pictures: PicturePreview[]; problems: string[]; ms: number }

/** Names of the full-screen pictures a course can bring along. */
export const SCENE_LABELS: Readonly<Record<SceneKey, string>> = {
  'scene/intro': 'Course intro picture', 'scene/clubhouse': 'Clubhouse picture (before the round)', 'scene/reaction': 'Picture between holes',
  'scene/scorecard': 'Scorecard background',
};
export const SCENE_NOTES: Readonly<Record<SceneKey, string>> = {
  'scene/intro': 'Shown full screen after the course is picked, and behind the best scores. The game writes the tournament and course names over the middle.',
  'scene/clubhouse': 'The window of the screen before the first hole, in place of the sky, the house, its trees and the lawn. The golfer stands in front of the left half.',
  'scene/reaction': 'Behind the golfer after every hole. The spectators stand in front of the lower half and the golfer in front of the middle and right. The game slowly moves this picture to the left; its mirror image follows.',
  'scene/scorecard': 'Behind the standings after every hole, the scorecards and the match-play standing. Panels cover most of the middle; a calm, slightly dark picture suits them best. It goes before the scorecard choice in the course settings.',
};

/** Picture keys in display order with readable names. */
export function pictureLabel(key: string): string {
  if (isSceneKey(key)) return SCENE_LABELS[key];
  const [k, n] = key.split('/');
  const names: Record<string, string> = {
    holePicture: 'Hole picture (pre-hole screen)', strip: 'Hole map strip (in round)', hudLabel: 'Yardage/par label',
    parRow: 'Scorecard par row', banner: 'Tournament banner', logo: 'Course logo', panel: 'Select-screen panel', card: 'Select-screen card',
  };
  return (names[k!] ?? k) + (n ? ' — ' + n : '');
}

let scratch: { archive: unknown; rom: RomSet } | undefined;

export async function previewArtwork(rom: RomSet, course: Course, slot: number): Promise<ArtworkPreview> {
  const t0 = performance.now();
  if (!scratch || scratch.archive !== rom.archive) scratch = { archive: rom.archive, rom: await RomSet.fromArchive(rom.archive) };
  const s = scratch.rom;
  s.reset();
  const problems: string[] = [];
  const choices = [{ slot, course }];
  const assets = usedAssets(choices);
  const missing = missingAssetIssues(choices, assets);
  if (missing.length) return { slot, pictures: [], problems: missing.map(i => i.message), ms: performance.now() - t0 };
  // the full build minus the zip; afterwards the scratch set holds the written pictures
  const res = pipelineBuild(s, [{ slot, course }], assets, { noZip: true });
  for (const i of res.report.issues) if (i.level !== 'info') problems.push(i.message);
  const r: IdentityReport | undefined = res.report.identity.find(x => x.slot === slot);
  if (!r) { if (!problems.length) problems.push('names/artwork were not written'); s.reset(); return { slot, pictures: [], problems, ms: performance.now() - t0 }; }
  rememberIdentityReport(course, slot, r);
  const p1 = s.p1(); const tiles = new SpriteTiles(s.c1, s.c2);
  const pictures: PicturePreview[] = [];
  const bases = courseSlotTheme(course, slot, collectAssets([course], assets))?.visual;
  for (const key of SCENE_KEYS) {
    const own = res.report.export?.scenes?.pictures.find(x => x.slot === slot && x.key === key);
    const card = key === 'scene/scorecard' && !own ? res.report.scorecards?.find(x => x.slot === slot) : undefined;
    const auto = card && card.source !== 'original' && card.source !== 'picture' ? 'made from ' + (card.source === 'sky' ? 'the course\'s sky' : 'your ' + SCENE_LABELS[card.source].toLowerCase()) : undefined;
    // the original backdrop between holes follows the scenery of the hole: show the first hole's
    const look = key === 'scene/reaction' ? (Array.isArray(bases) ? bases[0] : bases) ?? slot : slot;
    try { pictures.push({ key, image: renderScene(p1, tiles, look, key, own), info: { tiles: own?.tiles ?? 0 }, ...(own ? {} : { original: true }), ...(auto ? { note: auto } : {}) }); }
    catch (e) { problems.push(SCENE_LABELS[key] + ': could not render (' + (e as Error).message + ')'); }
  }
  for (const pr of r.pictures) {
    try { pictures.push({ key: pr.key, image: renderFrame(parseFrame(p1, pr.frame), tiles, storedPaletteRgb(p1, pr.palette)).image, info: pr }); }
    catch (e) { problems.push(pr.key + ': could not render (' + (e as Error).message + ')'); }
  }
  s.reset();
  return { slot, report: r, pictures, problems, ms: performance.now() - t0 };
}

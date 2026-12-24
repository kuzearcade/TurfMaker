/**
 * Artwork preview: runs the export itself (src/core/pipeline buildExport, no zip) for one slot on a
 * scratch copy of the ROM set, so holes (3D lists included), themes and the names/artwork writer
 * see exactly what a build sees, and renders every written picture back from the new tiles, palette and
 * frame record, so the preview shows what the hardware will show. No DOM access.
 */
import type { Course } from '../core/model/course';
import { RomSet } from '../core/rom/romset';
import { buildExport as pipelineBuild } from '../core/pipeline';
import { storedPaletteRgb, type IdentityReport, type PictureReport } from '../core/identity';
import { parseFrame, renderFrame, SpriteTiles, type RgbaImage } from '../core/gfx';
import { usedAssets, missingAssetIssues } from './export-build';
import { rememberIdentityReport } from './export-integration';

export interface PicturePreview { key: string; image: RgbaImage; info: PictureReport }
export interface ArtworkPreview { slot: number; report?: IdentityReport; pictures: PicturePreview[]; problems: string[]; ms: number }

/** Picture keys in display order with readable names. */
export function pictureLabel(key: string): string {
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
  for (const pr of r.pictures) {
    try { pictures.push({ key: pr.key, image: renderFrame(parseFrame(p1, pr.frame), tiles, storedPaletteRgb(p1, pr.palette)).image, info: pr }); }
    catch (e) { problems.push(pr.key + ': could not render (' + (e as Error).message + ')'); }
  }
  s.reset();
  return { slot, report: r, pictures, problems, ms: performance.now() - t0 };
}

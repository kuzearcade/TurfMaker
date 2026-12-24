/**
 * Replacing a generated picture with the user's own: the picture is embedded in the course file as an
 * artwork asset and referenced from artwork.overrides. Both changes are one undo step. No DOM access.
 */
import type { Course, EmbeddedAsset } from '../core/model/course';
import type { UserAsset } from '../core/model/asset';
import { assetToXml } from '../core/xml/asset-xml';
import { sha256Hex } from '../core/rom/validate';
import { MetaPatch } from './commands';

/** Embedded assets without the one 'key' shows now (kept when another picture still uses it). */
function withoutOld(c: Course, key: string): EmbeddedAsset[] {
  const old = c.artwork.overrides[key];
  if (!old || Object.entries(c.artwork.overrides).some(([k, v]) => k !== key && v === old)) return c.embeddedAssets;
  return c.embeddedAssets.filter(e => 'user:' + e.id !== old);
}

/** Command that shows 'png' (base64) for the picture 'key'. */
export async function overrideCommand(c: Course, key: string, png: string, name: string, dither: UserAsset['dither'], label = 'Replace picture'): Promise<MetaPatch> {
  const hash = await sha256Hex(new TextEncoder().encode(dither + ':' + png));
  const id = 'art-' + key.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '-' + hash.slice(0, 8);
  const xml = assetToXml({ id, name, author: c.meta.author, licence: c.meta.licence, kind: 'artwork',
    behaviour: { kind: 'picture' }, anchor: { x: 0, y: 0 }, dither, frames: [{ png, durationFrames: 1 }] });
  const embeddedAssets = [...withoutOld(c, key).filter(e => e.id !== id), { id, sha256: await sha256Hex(new TextEncoder().encode(xml)), xml }];
  return new MetaPatch(label, c, { artwork: { overrides: { ...c.artwork.overrides, [key]: 'user:' + id } }, embeddedAssets });
}

/** Command that goes back to the generated picture; undefined when it is not replaced. */
export function resetCommand(c: Course, key: string, label = 'Reset picture'): MetaPatch | undefined {
  if (!c.artwork.overrides[key]) return undefined;
  const embeddedAssets = withoutOld(c, key);
  const overrides = { ...c.artwork.overrides }; delete overrides[key];
  return new MetaPatch(label, c, { artwork: { overrides }, embeddedAssets });
}

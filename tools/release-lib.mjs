// Helpers for tools/release.mjs (kept separate so tests can import them without packaging).
import { readdirSync } from 'node:fs';
import { join, basename } from 'node:path';

/** names of ROM / BIOS set files and archives that must never be shipped */
export const FORBIDDEN_NAME = /(\.(zip|7z|rar|rom|bin|p1|p2|s1|m1|v1|v2|v3|v4|c1|c2|c3|c4|sp1|lo|sfix|neo|chd)$)|(^|[\/])(turfmast|neogeo|neocdz|aes)[^\/]*$/i;
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

export function walk(dir) {
  const files = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) files.push(...walk(p)); else files.push(p);
  }
  return files;
}
/** throws when a file is (or looks like) a ROM, BIOS or archive */
export function checkShippable(path, bytes) {
  const name = basename(path);
  if (FORBIDDEN_NAME.test(name)) return 'file name looks like a ROM/BIOS/archive: ' + name;
  if (bytes.length >= 4 && ZIP_MAGIC.every((b, i) => bytes[i] === b)) return 'file is a zip archive: ' + name;
  return undefined;
}


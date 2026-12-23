/**
 * Fingerprint of the inputs the 3D lists are derived from (terrain + stamp objects). Stored in the editor
 * model at import time so the bridge can tell an untouched original hole (keep its hand-made lists) from
 * an edited one (regenerate).
 */
import type { HoleObject } from '../course/types';
import { SCENE3D_TYPES } from './generate';

export function scene3dSignature(terrain: Uint16Array, width: number, height: number, objects: readonly Pick<HoleObject, 'type' | 'x' | 'y'>[]): string {
  let h = 0x811c9dc5 >>> 0;
  const mix = (v: number) => { h ^= v & 0xffff; h = Math.imul(h, 0x01000193) >>> 0; };
  mix(width); mix(height);
  for (let i = 0; i < terrain.length; i++) mix(terrain[i]!);
  for (const o of objects) if (SCENE3D_TYPES.has(o.type)) { mix(o.type); mix(o.x); mix(o.y); }
  return 'v1:' + h.toString(16).padStart(8, '0');
}

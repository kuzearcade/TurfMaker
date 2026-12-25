/**
 * User / pack assets. These are original works by users (or the project), never game data.
 * Images are stored as PNG (base64) exactly as imported plus the hardware-ready
 * conversion settings; tiles are re-encoded at export time.
 */
import type { MusicSettings } from '../music/arrange';

export const ASSET_FORMAT_VERSION = 1;

export type AssetKind = 'object' | 'terrain' | 'backdrop' | 'artwork' | 'emblem' | 'music';
/** Behaviour borrowed from an existing game object/surface (filled in from the format research). */
export type AssetBehaviour =
  | { kind: 'obstacle'; gameType: number }       // tree-like: collides
  | { kind: 'decoration'; gameType: number }     // no collision
  | { kind: 'surface'; surface: number }         // terrain texture with a game surface type
  | { kind: 'picture' }                          // artwork / emblem
  /**
   * Custom round theme (kind 'backdrop', see docs/format/custom-themes.md): frame 0 is the 512x96
   * panorama drawn as the sky/horizon band; base = original course (0-3) whose golfer scene, horizon
   * raster behaviour and default music the theme keeps; music = optional other course's music;
   * palettes = hardware palettes the panorama may use (1-4, default 4); ground = recoloured grass
   * (absent = the game's own).
   */
  | { kind: 'theme'; base: number; music?: number; palettes?: number; ground?: 'snow' | 'desert' | 'dry' | 'moonlit' }
  /** Music (kind 'music', see docs/format/music.md): how the MIDI file in UserAsset.midi is played. */
  | ({ kind: 'music' } & MusicSettings);

export interface AssetFrame {
  png: string;          // base64 PNG
  durationFrames: number;
}

export interface UserAsset {
  id: string;           // stable id, unique within its pack
  name: string;
  author: string;
  licence: string;
  /** page the picture came from (https), for third-party work */
  source?: string;
  kind: AssetKind;
  behaviour: AssetBehaviour;
  anchor: { x: number; y: number };
  collision?: { x: number; y: number; w: number; h: number };
  transparent?: string;   // "#rrggbb" colour treated as transparent on import
  dither: 'none' | 'ordered' | 'floyd-steinberg';
  /** pictures; empty for music */
  frames: AssetFrame[];
  /** kind 'music': the standard MIDI file, base64 */
  midi?: string;
  /** for terrain sets: named pieces (e.g. "edge-n", "corner-ne") -> frame index */
  pieces?: Record<string, number>;
}

export interface AssetPack {
  formatVersion: number;
  id: string;
  name: string;
  version: string;
  author: string;
  licence: string;
  description: string;
  assets: UserAsset[];
}

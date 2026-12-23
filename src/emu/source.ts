/**
 * Where the emulator comes from:
 * - split build (default): emu/player.html + emu/ntmneo.js + emu/ntmneo.wasm next to index.html;
 * - single-file build (index-full.html): the player page, ntmneo.js and a gzipped ntmneo.wasm are
 *   embedded as base64 blocks; the player runs from a blob: URL and receives the engine by postMessage;
 * - developer flag ?emu=fbneo: emu/fbneo/player.html (FinalBurn Neo is non-commercial, never shipped).
 */
export interface EmuEngine { url: string; payload?: { js: string; wasmGz: Uint8Array } }
export interface EmuSource { kind: 'split' | 'embedded' | 'fbneo-dev'; devNote?: string; load(): Promise<EmuEngine> }

function b64bytes(s: string): Uint8Array {
  const bin = atob(s.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const block = (id: string) => document.getElementById(id)?.textContent ?? '';

export function emuSource(): EmuSource {
  const q = new URLSearchParams(location.search);
  if (q.get('emu') === 'fbneo') return {
    kind: 'fbneo-dev',
    devNote: 'Developer flag: FinalBurn Neo engine (non-commercial licence, not distributed with this editor; you must build it yourself into emu/fbneo/).',
    load: async () => ({ url: new URL('emu/fbneo/player.html', location.href).href }),
  };
  if (document.getElementById('ntm-emu-player')) {
    let cached: EmuEngine | undefined;
    return { kind: 'embedded', load: async () => {
      if (!cached) {
        const html = new TextDecoder().decode(b64bytes(block('ntm-emu-player')));
        cached = { url: URL.createObjectURL(new Blob([html], { type: 'text/html' })),
          payload: { js: new TextDecoder().decode(b64bytes(block('ntm-emu-js'))), wasmGz: b64bytes(block('ntm-emu-wasm')) } };
      }
      return { url: cached.url, payload: { js: cached.payload!.js, wasmGz: cached.payload!.wasmGz.slice() } };
    } };
  }
  return { kind: 'split', load: async () => ({ url: new URL('emu/player.html', location.href).href }) };
}

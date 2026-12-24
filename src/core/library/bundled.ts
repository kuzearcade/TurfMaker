/**
 * Build-time slot for project asset packs (Phase 2d). Any packs/*.ntmassets.xml file in the repo is
 * inlined into the single-file build by Vite; an optional packs/<name>.sig.json holds
 * {"keyId": "...", "signature": "<base64 Ed25519>"}. The editor shows these packs as "Third Party Content".
 * Rules (licence, credit, source link) are in packs/README.md; npm run audit checks the folder like the rest of the repo.
 */
import type { AssetLibrary, PackSignature } from './library';

const packFiles = import.meta.glob('../../../packs/*.ntmassets.xml', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const sigFiles = import.meta.glob('../../../packs/*.sig.json', { import: 'default', eager: true }) as Record<string, PackSignature>;

export interface BundledPack { file: string; xml: string; signature?: PackSignature }

export function bundledPacks(): BundledPack[] {
  return Object.keys(packFiles).sort().map(f => {
    const sig = sigFiles[f.replace(/\.ntmassets\.xml$/, '.sig.json')];
    return { file: f.split('/').pop()!, xml: packFiles[f]!, ...(sig ? { signature: sig } : {}) };
  });
}

/** Register bundled packs (enabled on first install; the user's enable/disable choice is kept afterwards). */
export async function installBundledPacks(lib: AssetLibrary, packs: BundledPack[] = bundledPacks()): Promise<string[]> {
  const errors: string[] = [];
  for (const p of packs) {
    try { await lib.addPackXml(p.xml, { bundled: true, ...(p.signature ? { signature: p.signature } : {}) }); }
    catch (e) { errors.push(p.file + ': ' + (e as Error).message); }
  }
  return errors;
}

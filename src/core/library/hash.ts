/** Content hashes for user assets and packs (SHA-256 over the canonical XML text). */
import { assetToXml } from '../xml/asset-xml';
import type { UserAsset } from '../model/asset';

const enc = new TextEncoder();

export async function sha256HexOf(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? enc.encode(data) : data;
  const d = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Hash of the asset's canonical XML (stable across save/load because the writer is deterministic). */
export function assetHash(a: UserAsset): Promise<string> { return sha256HexOf(assetToXml(a)); }

/**
 * Optional Ed25519 signatures for asset packs (verify only). A pack manifest is a canonical
 * text listing the pack fields and every asset's id + SHA-256; the signature covers its UTF-8 bytes.
 * Trusted keys: none by default (TRUSTED_PACK_KEYS is empty); a future project repository adds its key here.
 */
import type { AssetPack } from '../model/asset';
import { assetHash } from './hash';

export interface PackManifest {
  id: string; version: string; licence: string; author: string;
  assets: { id: string; sha256: string }[];
}

export interface TrustedKey { id: string; /** raw 32-byte Ed25519 public key, base64 */ publicKey: string }
export const TRUSTED_PACK_KEYS: readonly TrustedKey[] = [];

export type SignatureStatus = 'unsigned' | 'valid' | 'invalid' | 'unknown-key' | 'unsupported';

export async function packManifest(p: AssetPack): Promise<PackManifest> {
  const assets = [];
  for (const a of p.assets) assets.push({ id: a.id, sha256: await assetHash(a) });
  assets.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return { id: p.id, version: p.version, licence: p.licence, author: p.author, assets };
}

export function manifestText(m: PackManifest): string {
  const lines = ['ntm-asset-pack-manifest 1', 'id ' + m.id, 'version ' + m.version, 'licence ' + m.licence, 'author ' + m.author];
  for (const a of m.assets) lines.push('asset ' + a.sha256 + ' ' + a.id);
  return lines.join('\n') + '\n';
}

const b64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export async function ed25519Supported(): Promise<boolean> {
  try {
    await crypto.subtle.importKey('raw', new Uint8Array(32) as BufferSource, { name: 'Ed25519' }, false, ['verify']);
    return true;
  } catch (e) {
    // an all-zero key may be rejected as invalid even where Ed25519 exists
    return !(e instanceof Error && /not supported|unrecognized|NotSupported/i.test(e.name + ' ' + e.message));
  }
}

/** Verify a detached signature (base64) of the pack's manifest against the trusted keys. */
export async function verifyPack(p: AssetPack, sig?: { keyId: string; signature: string }, keys: readonly TrustedKey[] = TRUSTED_PACK_KEYS): Promise<SignatureStatus> {
  if (!sig) return 'unsigned';
  const key = keys.find(k => k.id === sig.keyId);
  if (!key) return 'unknown-key';
  let k: CryptoKey;
  try { k = await crypto.subtle.importKey('raw', b64(key.publicKey) as BufferSource, { name: 'Ed25519' }, false, ['verify']); }
  catch { return 'unsupported'; }
  const data = new TextEncoder().encode(manifestText(await packManifest(p)));
  try { return (await crypto.subtle.verify({ name: 'Ed25519' }, k, b64(sig.signature) as BufferSource, data as BufferSource)) ? 'valid' : 'invalid'; }
  catch { return 'invalid'; }
}

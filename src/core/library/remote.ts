/**
 * "Load pack from URL" (Phase 2d) — disabled by default. The editor makes no network requests:
 * index.html's CSP has connect-src 'none'. Turning this on needs BOTH the user's opt-in
 * (library setting allowPackUrls) AND a build that relaxes connect-src for the chosen host.
 * Until then this function refuses.
 */
import type { AssetLibrary, PackSignature } from './library';
import { LibraryError } from './library';

export const MAX_REMOTE_PACK_BYTES = 32 * 1024 * 1024;

export async function loadPackFromUrl(lib: AssetLibrary, url: string, o: { fetchFn?: typeof fetch; signature?: PackSignature } = {}) {
  if (!lib.settings.allowPackUrls) throw new LibraryError('Loading packs from the internet is turned off. Download the .ntmassets.xml file and import it instead.');
  let u: URL;
  try { u = new URL(url); } catch { throw new LibraryError('Not a valid URL.'); }
  if (u.protocol !== 'https:') throw new LibraryError('Only https:// pack URLs are allowed.');
  const f = o.fetchFn ?? globalThis.fetch;
  if (!f) throw new LibraryError('This browser cannot download files.');
  const res = await f(u.toString(), { credentials: 'omit', redirect: 'error' });
  if (!res.ok) throw new LibraryError('Download failed: HTTP ' + res.status);
  const text = await res.text();
  if (text.length > MAX_REMOTE_PACK_BYTES) throw new LibraryError('Pack is too large.');
  return lib.addPackXml(text, o.signature ? { signature: o.signature } : {});
}

// Test page for the standalone asset UI (served by a Vite dev server inside tests/e2e/assets.spec.ts).
import { createLibrary, mountAssetLibrary } from '../../src/assets-ui';

const lib = await createLibrary(null);
mountAssetLibrary(document.getElementById('lab')!, { library: lib });
(window as unknown as { __lib: unknown }).__lib = lib;
document.body.dataset.ready = '1';

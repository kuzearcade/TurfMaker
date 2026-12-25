/**
 * Entry point: ROM gate first; the editor only mounts after the user's own turfmast.zip
 * validates. Real back ends (catalogue, renderers, hole reader) are registered with
 * setPortsFactory() here once they exist; until then the schematic placeholders are used.
 */
import './styles/app.css';
import { initColorScheme } from './ui/color-scheme';
import { mountGate } from './ui/gate';
import { mountEditor } from './ui/editor';
import { createPorts, setPortsFactory } from './ui/ports';
import { romPorts, RomValidator } from './ui/real-ports';
import type { RomSet } from './core/rom/romset';
import type { AssetLibrary } from './core/library';
import { withCustomTerrain } from './ui/custom-assets';
import { RomGroundColours } from './ui/ground-view';
import { setExportAssetResolver } from './ui/export-build';

// Developer escape hatch (vite dev, or a build with VITE_NTM_ALLOW_SKIP=1): open the editor without a ROM.
// Release builds never offer it.
const allowSkip = import.meta.env.DEV || import.meta.env.VITE_NTM_ALLOW_SKIP === '1';

// ROM-backed catalogue, renderers and hole reader (falls back to placeholders without a ROM).
setPortsFactory(romPorts);

// light / dark colour scheme (Auto follows the browser/OS setting)
initColorScheme();

const app = document.getElementById('app')!;

async function startEditor(rom: RomSet | null): Promise<void> {
  const ports = createPorts(rom);
  const opts: Parameters<typeof mountEditor>[1] = { rom, ports, onForgetRom: () => location.reload() };
  // the user's own asset library (custom objects, terrain textures, packs) once the ROM is in
  if (rom) {
    let library: AssetLibrary | undefined;
    try {
      const { createLibrary, withLibrary, withLibraryObjects, TextureImages } = await import('./ui/library-wiring');
      library = await createLibrary(rom);
      const lib = library;
      const resolve = (ref: string) => lib.resolve(ref);
      const base = ports.catalogue;
      ports.catalogue = withLibrary(base, lib);
      ports.objects = withLibraryObjects(ports.objects, lib);
      const fill = (s: number) => base.items().find(i => i.group === 'terrain' && i.surface === s && i.terrainWord !== undefined)?.terrainWord;
      ports.terrain = withCustomTerrain(ports.terrain, resolve, fill, ports.ground && ((...a) => ports.ground!.texture(...a)));
      if (ports.ground instanceof RomGroundColours) ports.ground.setThemes(resolve);
      const images = new TextureImages(resolve);
      ports.textures = { geometry: ref => images.get(ref)?.geometry };
      setExportAssetResolver(resolve);
      if (ports.validator instanceof RomValidator) ports.validator.setCustomAssets(resolve, fill);
      opts.library = lib;
    } catch (e) { console.error('asset library unavailable', e); }
  }
  if (allowSkip && location.hash === '#dev-demo') opts.initialCourse = (await import('./ui/demo')).demoCourse();
  const store = mountEditor(app, opts);
  if (ports.ground instanceof RomGroundColours) ports.ground.setCourse(() => store.course ?? undefined);
  // Read-only inspection hook for the end-to-end tests (opt-in with ?e2e in the URL).
  if (new URLSearchParams(location.search).has('e2e')) (window as unknown as { __ntm: unknown }).__ntm = store;
}

if (allowSkip && (location.hash === '#dev-no-rom' || location.hash === '#dev-demo')) void startEditor(null);
else mountGate(app, {
  onReady: rom => void startEditor(rom),
  allowSkip,
  onSkip: () => void startEditor(null),
});

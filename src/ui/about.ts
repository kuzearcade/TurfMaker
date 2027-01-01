/**
 * About / Credits / Legal dialog (Help menu and the ROM gate footer). Static text only: the links are
 * plain navigations in a new tab, so the page's CSP (connect-src 'none') is unaffected.
 * Keep docs/credits.md and docs/legal.md in step with the text here.
 */
import { h } from './dom';
import { version } from '../../package.json';

export const APP_NAME = 'Turf Maker';
export const APP_VERSION: string = version;
export const SOURCE_URL = 'https://github.com/kuzearcade/turfmaker';
export const ISSUES_URL = 'https://github.com/kuzearcade/turfmaker/issues';
export const MAME_TAG = 'mame0285';
export const MAME_SOURCE_URL = 'https://github.com/mamedev/mame/tree/' + MAME_TAG;
export const MAME_VERSION = '0.285';

export type AboutTab = 'about' | 'credits' | 'legal';

export interface Credit { name: string; role: string; who: string; licence: string; url?: string }

/** Everything Turf Maker uses or ships, with its authors and licence. */
export const CREDITS: Credit[] = [
  { name: 'MAME', role: 'The in-browser test emulator is a custom build based on MAME ' + MAME_VERSION + ' (Neo Geo driver only), compiled to WebAssembly. It is not an official MAME release.',
    who: 'The MAME team (MAMEdev) and contributors', licence: 'GPL-2.0-or-later for MAME as a whole; many individual source files are BSD-3-Clause', url: 'https://www.mamedev.org/' },
  { name: 'MAME Neo Geo driver', role: 'Neo Geo hardware emulation (neogeo.cpp, neogeo_spr.cpp). Hardware research by Charles MacDonald; thanks to Fuzz.',
    who: 'Bryan McPhail, Ernesto Corvi, Andrew Prime, Zsolt Vasvari', licence: 'BSD-3-Clause' },
  { name: 'MAME Neo Geo cartridge and controller devices', role: 'Cartridge slot, protection and controller ports', who: 'S. Smith, David Haywood, Fabio Priuli', licence: 'BSD-3-Clause' },
  { name: 'MAME CPU and sound cores', role: '68000 core (Olivier Galibert), Z80 core (Juergen Buchmueller), YM2610 sound via ymfm (Aaron Giles), uPD1990A clock (Curt Coder, hap)',
    who: 'Olivier Galibert, Juergen Buchmueller, Aaron Giles, Curt Coder, hap', licence: 'BSD-3-Clause' },
  { name: 'Emscripten', role: 'Compiles MAME to WebAssembly; its runtime code is part of the emulator files', who: 'Emscripten authors', licence: 'MIT / University of Illinois NCSA', url: 'https://emscripten.org/' },
  { name: 'fflate', role: 'Zip reading and writing (bundled in the page)', who: 'Arjun Barrett', licence: 'MIT', url: 'https://github.com/101arrowz/fflate' },
  { name: 'fast-xml-parser', role: 'Course, asset and theme XML parsing (bundled in the page)', who: 'Amit Kumar Gupta', licence: 'MIT', url: 'https://github.com/NaturalIntelligence/fast-xml-parser' },
  { name: 'Poly Haven skies', role: 'Third Party Content: Alpine valley, Green mountains, Alpine forest, Rocky desert, Snowy field, Sunset fairway, Parkland course, Beach sunrise, Lake sunset, Pink coast, Mountain sunset', who: 'Greg Zaal, Andreas Mischok, Dimitrios Savva, Jarod Guest, Rico Cilliers (Poly Haven)', licence: 'CC0-1.0', url: 'https://polyhaven.com/' },
  { name: 'Skyline Background', role: 'Third Party Content: City at night', who: 'FabinhoSC', licence: 'CC0-1.0', url: 'https://opengameart.org/content/skyline-background' },
  { name: 'Rocky desert landscape', role: 'Third Party Content: Red desert', who: 'Emcee Flesher, after Quantiset', licence: 'CC0-1.0', url: 'https://opengameart.org/content/rocky-desert-landscape-layered-looping' },
  { name: 'Ice planet landscape', role: 'Third Party Content: Ice world', who: 'Reemax, after Emcee Flesher and Quantiset', licence: 'CC0-1.0', url: 'https://opengameart.org/content/ice-planet-landscape-layered-looping' },
  { name: 'Warped Ocean View', role: 'Third Party Content: Ocean clouds, Ocean night', who: 'ansimuz (Luis Zuno)', licence: 'CC0-1.0', url: 'https://opengameart.org/content/warped-ocean-view' },
  { name: 'Desert level decorations', role: 'Third Party Content: Joshua trees, cacti, agaves and boulders', who: 'ScratchIO', licence: 'CC0-1.0', url: 'https://opengameart.org/content/desert-level-decorations-pixel-art' },
  { name: 'Pixel Pine Tree Assets', role: 'Third Party Content: Dead pines and stumps', who: 'pistachio', licence: 'CC0-1.0', url: 'https://opengameart.org/content/pixel-pine-tree-assets-10-pack' },
  { name: 'Pixelsphere tileset', role: 'Third Party Content: Palm trees', who: 'cynicmusic', licence: 'CC0-1.0', url: 'https://opengameart.org/content/pixelsphere-32x32-tileset-grass-trees' },
  { name: 'Desert - Assets', role: 'Third Party Content: Painted cacti and rock formations', who: 'Cethiel', licence: 'CC0-1.0', url: 'https://opengameart.org/content/desert-assets' },
  { name: 'Foliage Pack and Nature Kit', role: 'Third Party Content: Autumn cypress, stone head and column, canoe', who: 'Kenney', licence: 'CC0-1.0', url: 'https://kenney.nl/' },
  { name: 'Holiday Kit', role: 'Third Party Content (Christmas): cottage, reindeer, nutcracker, gingerbread man, lantern, train, sleigh, rocks and more, rendered from the 3D models; also in three Christmas skies', who: 'Kenney', licence: 'CC0-1.0', url: 'https://opengameart.org/content/holiday-kit' },
  { name: 'FREE Pixel Art Christmas Trees Pack - Animated', role: 'Third Party Content (Christmas): decorated Christmas trees, by day and with lights at night; also in the village sky and the pictures of the Christmas courses', who: 'karsiori', licence: 'CC0-1.0', url: 'https://karsiori.itch.io/free-pixel-art-christmas-trees' },
  { name: 'Spruce Tree Pack - Pixel Art - Animated', role: 'Third Party Content: Spruces', who: 'karsiori', licence: 'CC0-1.0', url: 'https://karsiori.itch.io/spruce-tree-pack-pixel-art-animated' },
  { name: 'Pixel Art Spruce Tree Pack - Snow Edition', role: 'Third Party Content: Snowy pine, frosted pine, snowy firs (also in the skies and pictures of the Christmas courses)', who: 'karsiori', licence: 'CC0-1.0', url: 'https://karsiori.itch.io/pixel-art-spruce-tree-pack-animated' },
  { name: 'FREE Pixel Art Tree Pack', role: 'Third Party Content: Autumn trees', who: 'karsiori', licence: 'CC0-1.0', url: 'https://karsiori.itch.io/free-pixel-art-tree-pack' },
  { name: 'FREE Pixel Art Flower Pack', role: 'Third Party Content: Red flower', who: 'karsiori', licence: 'CC0-1.0', url: 'https://karsiori.itch.io/free-pixel-art-flower-pack' },
  { name: 'RPG Nature Tileset', role: 'Third Party Content: Wooden sign, log, grey rock', who: 'Stealthix', licence: 'CC0-1.0', url: 'https://stealthix.itch.io/rpg-nature-tileset' },
  { name: 'KayKit Holiday Bits', role: 'Third Party Content (Christmas): snowmen, candy cane, presents, rendered from the 3D models; also in the winter valley sky and the pictures of the Christmas courses', who: 'Kay Lousberg', licence: 'CC0-1.0', url: 'https://kaylousberg.itch.io/holiday-bits' },
  { name: 'Santa Claus Figure', role: 'Third Party Content (Christmas): Santa Claus, rendered from the 3D model (made with Mint\'s AI model generator); also in the pictures of the Christmas courses', who: 'Mint (mint.gg)', licence: 'CC0-1.0', url: 'https://mint.gg/free-3d-models/santa-claus-figure' },
  { name: 'Cute Reindeer Character', role: 'Third Party Content (Christmas): Reindeer in a jumper', who: 'Segel', licence: 'CC0-1.0', url: 'https://opengameart.org/content/cute-reindeer-character' },
  { name: 'Christmas carols (MIDI files on Wikimedia Commons)', role: 'Third Party Content (music): Jingle Bells, Silent Night, Go, Tell It on the Mountain, We Wish You a Merry Christmas, Deck the Halls, Good King Wenceslas; arranged for the game\'s sound chip by Turf Maker', who: 'Peter Gerloff (Rabanus Flavus)', licence: 'CC0-1.0', url: 'https://commons.wikimedia.org/wiki/User:Rabanus_Flavus' },
  { name: 'Rocks', role: 'Third Party Content: Pale, brown and dark rocks', who: 'Écrivain', licence: 'CC0-1.0', url: 'https://opengameart.org/content/rocks' },
  { name: 'ntm-decomp', role: 'Research reference: documentation and metadata about how Neo Turf Masters works (no code or data copied)', who: 'Blake Bratcher and contributors', licence: 'MIT', url: 'https://github.com/blakebratcher/ntm-decomp' },
  { name: 'Vite, vite-plugin-singlefile, TypeScript', role: 'Build tools (not shipped)', who: 'Their authors', licence: 'MIT / Apache-2.0' },
  { name: 'Vitest, Playwright', role: 'Test tools (not shipped)', who: 'Their authors', licence: 'MIT / Apache-2.0' },
];

/** People who reported problems that were fixed. */
export const BUG_REPORTERS: { who: string; what: string }[] = [
  { who: 'matijaerceg (Reddit)', what: 'File and Help menus that stayed open and overlapped' },
  { who: 'lithy (Neo-Geo.com forums)', what: 'Reset after Start when all four courses use many custom objects; flags beside the hole on raised greens; hole jumping on greens near the map edge; hills missing from overhead; scorecard title off centre' },
];

export const LEGAL_PARAGRAPHS: string[] = [
  'Turf Maker is an unofficial fan tool. It is not affiliated with, endorsed by or sponsored by SNK, Nazca or any other holder of rights in Neo Turf Masters. Neo Turf Masters, Big Tournament Golf, Neo Geo and SNK are trademarks of their respective owners; all other trademarks belong to their owners.',
  'Turf Maker contains no game program code, graphics, sound, data or BIOS. To use it you must supply your own legally obtained copy of the MAME turfmast.zip ROM set (and neogeo.zip for the test emulator). Everything runs locally in your browser: your ROM files are never uploaded and the page makes no network requests.',
  'The skies, objects, textures and music under Third Party Content are, apart from a few of our own, by other artists, who released them under CC0 1.0 (public domain dedication). They are listed under Credits and, item by item with sources and changes, in THIRD_PARTY_NOTICES.md. The authors do not endorse Turf Maker.',
  'Course, asset and theme files you save contain only your own work, any Third Party Content you used, and no game data. ROM sets you export are made from your own ROM on your own computer; they are for your personal use, and you should not distribute them.',
  'Turf Maker\'s own code is released under the MIT License. The licence does not cover Neo Turf Masters or any game content, which remain the property of their owners.',
  'The optional test emulator is a separate program: a custom build based on MAME ' + MAME_VERSION + ', licensed under the GNU General Public License version 2 or later (individual MAME source files may use less restrictive licences such as BSD-3-Clause). Its corresponding source is the unmodified MAME source at the tag ' + MAME_TAG + ' plus the build script tools/emu/build-mame-wasm.sh in the Turf Maker source repository, available to anyone at no charge. The editor only starts the emulator on request and exchanges messages with it; the GPL covers the emulator files, not the editor. MAME is a registered trademark of Gregory Ember; Turf Maker is not endorsed by the MAME team.',
  'This software is provided "as is", without warranty of any kind. See the LICENSE file for the full terms.',
];

function link(href: string, text: string): HTMLAnchorElement {
  return h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
}

/** The MAME licence text embedded in index-full.html by tools/emu/package-emu.mjs --full, if present. */
export function embeddedEmulatorLicence(doc: Document = document): string | undefined {
  return embeddedText('ntm-emu-licence', doc);
}

/** The MIT licence texts (Turf Maker, fflate, fast-xml-parser) embedded in index-full.html, if present. */
export function embeddedLibraryLicences(doc: Document = document): string | undefined {
  return embeddedText('ntm-licences', doc);
}

/** Decodes a base64 UTF-8 text block (a script element of type application/octet-stream) by id. */
function embeddedText(id: string, doc: Document): string | undefined {
  const el = doc.getElementById(id);
  if (!el?.textContent) return undefined;
  try {
    const bin = atob(el.textContent.replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch { return undefined; }
}

function aboutPanel(): HTMLElement {
  return h('div', {},
    h('p', {}, h('strong', {}, APP_NAME), ' version ' + APP_VERSION),
    h('p', {}, 'A browser-based course editor for Neo Turf Masters. Build golf courses, share them as small XML files and export them into a copy of your own ROM set.'),
    h('ul', {},
      h('li', {}, 'Source code: ', link(SOURCE_URL, SOURCE_URL)),
      h('li', {}, 'Report a problem or suggest a feature: ', link(ISSUES_URL, ISSUES_URL))),
    h('p', { class: 'muted small' }, 'Emulation in the test panel by MAME. Unofficial fan tool; see Legal.'));
}

function creditsPanel(): HTMLElement {
  return h('div', {},
    h('p', {}, APP_NAME + ' is built on the work of these projects and people. Thank you!'),
    h('ul', { class: 'credits' }, CREDITS.map(c => h('li', {},
      h('strong', {}, c.name), ' — ', c.role.replace(/\.$/, ''), '. ', c.who, '. Licence: ', c.licence, '.', c.url ? [' ', link(c.url, c.url)] : null))),
    h('h3', {}, 'Bug reports'),
    h('p', {}, 'Thanks for the heads up:'),
    h('ul', { class: 'credits' }, BUG_REPORTERS.map(b => h('li', {}, h('strong', {}, b.who), ' — ', b.what, '.'))),
    h('p', { class: 'small' }, 'Full licence texts: LICENSE and THIRD_PARTY_NOTICES.md in the source repository and release folder; MAME\'s are in the emu folder (see Legal).'));
}

function licenceText(summary: string, text: string): HTMLElement {
  return h('details', {}, h('summary', {}, summary),
    h('pre', { class: 'licence-text', style: { whiteSpace: 'pre-wrap', maxHeight: '40vh', overflow: 'auto', fontSize: '12px' } }, text));
}

function legalPanel(doc: Document): HTMLElement {
  const libs = embeddedLibraryLicences(doc);
  const embedded = embeddedEmulatorLicence(doc);
  const emu = embedded
    ? licenceText('MAME licence and source offer (included in this file)', embedded)
    : h('ul', {},
        h('li', {}, 'MAME source (' + MAME_TAG + '): ', link(MAME_SOURCE_URL, MAME_SOURCE_URL)),
        h('li', {}, 'Build script: tools/emu/build-mame-wasm.sh in ', link(SOURCE_URL, SOURCE_URL)),
        h('li', {}, 'With the emulator files installed: ', link('emu/SOURCE-OFFER.txt', 'source offer'), ', ', link('emu/COPYING.txt', 'MAME COPYING'), ', ', link('emu/legal/GPL-2.0.txt', 'GNU GPL v2'), ', ', link('emu/legal/BSD-3-Clause.txt', 'BSD-3-Clause')));
  return h('div', {}, LEGAL_PARAGRAPHS.map(p => h('p', {}, p)),
    libs ? [h('h3', {}, 'Editor licences'), licenceText('MIT licence texts of Turf Maker, fflate and fast-xml-parser (included in this file)', libs)] : null,
    h('h3', {}, 'Emulator licence'), emu);
}

/** Opens the About dialog on the given tab (About, Credits or Legal). */
export function openAbout(tab: AboutTab = 'about', doc: Document = document): HTMLDialogElement {
  doc.querySelector('dialog.about')?.remove();
  const d = h('dialog', { class: 'dlg about', 'aria-labelledby': 'about-title', style: { width: 'min(760px, 96vw)' } }) as HTMLDialogElement;
  const tabs: [AboutTab, string][] = [['about', 'About'], ['credits', 'Credits'], ['legal', 'Legal']];
  const body = h('div', { class: 'about-body', role: 'tabpanel', tabindex: '0', style: { maxHeight: '60vh', overflow: 'auto' } });
  const btns = new Map<AboutTab, HTMLButtonElement>();
  const title = h('h2', { id: 'about-title' }, '');
  const show = (t: AboutTab) => {
    for (const [k, b] of btns) { b.setAttribute('aria-selected', String(k === t)); b.tabIndex = k === t ? 0 : -1; b.classList.toggle('primary', k === t); }
    title.textContent = t === 'about' ? 'About ' + APP_NAME : t === 'credits' ? 'Credits' : 'Legal';
    body.dataset.tab = t;
    body.replaceChildren(t === 'about' ? aboutPanel() : t === 'credits' ? creditsPanel() : legalPanel(doc));
    body.setAttribute('aria-labelledby', 'about-tab-' + t);
  };
  const list = h('div', { role: 'tablist', 'aria-label': 'About sections', style: { display: 'flex', gap: '6px', marginBottom: '10px' },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const i = tabs.findIndex(([k]) => btns.get(k)?.getAttribute('aria-selected') === 'true');
      const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]![0];
      show(n); btns.get(n)?.focus(); e.preventDefault();
    } },
    tabs.map(([k, label]) => { const b = h('button', { type: 'button', role: 'tab', id: 'about-tab-' + k, 'data-tab': k, onclick: () => show(k) }, label); btns.set(k, b); return b; }));
  d.append(title, list, body, h('div', { class: 'dlg-buttons' }, h('button', { type: 'button', onclick: () => { d.close(); d.remove(); } }, 'Close')));
  d.addEventListener('close', () => d.remove());
  doc.body.appendChild(d);
  show(tab);
  if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
  return d;
}

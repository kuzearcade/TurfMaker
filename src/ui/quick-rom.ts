/**
 * The shortest way from a ready-made course set to a playable ROM: one button that builds the set into the visitor's
 * own ROM and downloads it. Used on the start page (also through a link such as #christmas) and in the ready-made sets.
 */
import { h, replace, announce } from './dom';
import type { RomSet } from '../core/rom/romset';
import { courseSetFromXml, type CourseSet } from '../core/xml/set-xml';
import { runExport } from './export-run';
import { bundledSets, openSetTabs } from './course-sets';
import { Store } from './store';
import { openEmulatorPanel } from '../emu/panel';
import { download } from './files';

/** Name used in links: https://…/#christmas */
export const setSlug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
/** The ready-made set a link asks for, if any. */
export function linkedSet(hash: string): CourseSet | undefined {
  const want = hash.replace(/^#/, '').toLowerCase(); if (!want) return undefined;
  return readySets().find(s => setSlug(s.name) === want);
}
export const readySets = (): CourseSet[] => bundledSets().map(courseSetFromXml);

export function howToPlay(): HTMLElement {
  return h('div', { class: 'small how-to-play' }, h('strong', {}, 'How to play it'), h('ul', {},
    h('li', {}, 'Keep a copy of your original file first: the new one has the same name, because MAME looks for exactly that name.'),
    h('li', {}, 'MAME: put the new turfmast.zip into your roms folder next to neogeo.zip and start turfmast. MAME reports wrong checksums; that is expected for a changed game, confirm and play.'),
    h('li', {}, 'Flash carts and MiSTer: convert the new turfmast.zip with the usual tool for your device.'),
    h('li', {}, 'It is made from your own ROM on this computer. Please share the course files, not the ROM.')));
}

/** Button, progress and result for one set. */
export function romMaker(rom: RomSet, set: CourseSet, primary = true): HTMLElement {
  const label = 'Make the ' + set.name + ' ROM';
  const bar = h('progress', { class: 'progress', max: '1', value: '0', hidden: true, 'aria-label': 'Progress' }) as HTMLProgressElement;
  const text = h('div', { class: 'small', role: 'status' });
  const make = async () => {
    btn.disabled = true; bar.hidden = false; bar.value = 0; text.className = 'small';
    try {
      const r = await runExport(rom, set.courses, (step, f) => { bar.value = f; text.textContent = step + '…'; });
      if (!r.ok) throw new Error(r.issues.find(i => i.level === 'error')?.message ?? 'the ROM could not be built');
      const save = () => download('turfmast.zip', r.zip, 'application/zip');
      save();
      replace(text, h('p', {}, '✔ Your ' + set.name + ' ROM is ready: turfmast.zip was saved to your downloads. ', h('button', { type: 'button', class: 'small', onclick: save }, 'Download again')), howToPlay());
      announce('Your ROM is ready.');
    } catch (e) { text.className = 'small error'; text.textContent = 'That did not work: ' + (e as Error).message; }
    bar.hidden = true; btn.disabled = false;
  };
  const btn = h('button', { type: 'button', class: primary ? 'primary' : '', onclick: () => void make() }, '⬇ ' + label) as HTMLButtonElement;
  // a store of its own: the courses are not opened in the editor and nothing is saved
  const test = h('button', { type: 'button', title: 'Play it right here in an emulator (needs your neogeo.zip)', onclick: () => {
    const store = new Store(), fresh = readySets().find(s => s.name === set.name) ?? set;
    openSetTabs(store, fresh);
    void openEmulatorPanel({ store, rom, title: 'Test the ' + set.name + ' ROM', autoStart: true });
  } }, '▶ Test the ' + set.name + ' ROM in browser');
  return h('div', { class: 'rom-maker', 'data-set': set.name }, h('div', { class: 'row wrap' }, btn, test, bar), text);
}

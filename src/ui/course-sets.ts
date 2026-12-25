/**
 * Course sets in the editor: save up to four courses as one .ntmset.xml file, open such a file as tabs that
 * stay together for the export, and the ready-made sets that ship with the editor (courses/).
 */
import { h, replace, announce } from './dom';
import type { Store, OpenCourse } from './store';
import type { Course } from '../core/model/course';
import { courseFromXml } from '../core/xml/course-xml';
import { courseSetFromXml, courseSetToXml, type CourseSet, type SetEntry } from '../core/xml/set-xml';
import { listProjects, type SavedProject } from './persist';
import { download, safeFileName } from './files';
import { SLOT_NAMES } from './export-build';
import { embeddedAssetMap } from './custom-assets';
import { THUMBNAIL_KEY } from '../core/identity/thumbnail';
import { pngBase64ToRgba, rgbaToCanvas } from '../assets-ui/image-io';

const setFiles = import.meta.glob('../../courses/*/*.ntmset.xml', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
/** Text of the course sets that ship with the editor. */
export const bundledSets = (): string[] => Object.keys(setFiles).sort().map(k => setFiles[k]!);

type Dialog = (title: string, body: HTMLElement[], buttons: [string, () => boolean | void, string?][]) => HTMLDialogElement;

/** Open every course of a set as its own tab, in slot order. An untouched new course makes room for them. */
export function openSetTabs(store: Store, set: CourseSet): OpenCourse[] {
  const only = store.courses.length === 1 ? store.courses[0]! : undefined;
  const id = 'set-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  const opened = set.courses.map(({ slot, course }) => {
    course.meta.preferredSlot = slot as 0 | 1 | 2 | 3;
    const oc = store.open(course); oc.set = { id, name: set.name, slot };
    return oc;
  });
  if (only?.blank && !only.dirty && !only.undo.length) store.close(store.courses.indexOf(only));
  store.activate(store.courses.indexOf(opened[0]!));
  return opened;
}

/** Which open course goes into which slot when saving a set: the current set, else preferred slots, then free ones. */
export function suggestSlots(courses: readonly OpenCourse[], current: OpenCourse | undefined): (OpenCourse | null)[] {
  const out: (OpenCourse | null)[] = [null, null, null, null];
  const setId = current?.set?.id;
  if (setId) { for (const oc of courses) if (oc.set?.id === setId) out[oc.set.slot] = oc; return out; }
  const rest = courses.filter(oc => !oc.blank || oc.dirty || oc.undo.length);
  if (current && rest.includes(current)) rest.unshift(...rest.splice(rest.indexOf(current), 1));
  const later = rest.filter(oc => { const s = oc.course.meta.preferredSlot; if (s === undefined || out[s]) return true; out[s] = oc; return false; });
  for (const oc of later) { const s = out.indexOf(null); if (s < 0) break; out[s] = oc; }
  return out;
}

export interface SaveSetDeps {
  store: Store; dialog: Dialog;
  /** the course with its custom assets embedded, when the user wants that */
  embed: (c: Course) => Promise<{ course: Course; missing: string[] }>;
}

export async function openSaveSet(d: SaveSetDeps): Promise<void> {
  const { store } = d;
  const saved: SavedProject[] = await listProjects().catch(() => []);
  const openIds = new Set(store.courses.map(c => c.id));
  const sources: { key: string; label: string; oc?: OpenCourse; course: () => Course }[] = [
    ...store.courses.map((oc, i) => ({ key: oc.id, label: oc.course.meta.name + ' (open tab ' + (i + 1) + ')', oc, course: () => oc.course })),
    ...saved.filter(p => !openIds.has(p.id)).map(p => ({ key: p.id, label: p.name + ' (autosaved ' + p.modified.slice(0, 10) + ')', course: () => courseFromXml(p.xml) })),
  ];
  const choice = suggestSlots(store.courses, store.current).map(oc => oc?.id ?? null);
  const first = store.current;
  const name = h('input', { type: 'text', value: first?.set?.name || 'My course set', 'data-testid': 'set-name' }) as HTMLInputElement;
  const author = h('input', { type: 'text', value: first?.course.meta.author ?? '' }) as HTMLInputElement;
  const desc = h('textarea', { rows: '2' }) as HTMLTextAreaElement;
  const rows = h('tbody'), problem = h('p', { class: 'error small', role: 'alert' });
  const field = (label: string, el: HTMLElement) => h('label', { class: 'field' }, label, el);
  const render = () => replace(rows, SLOT_NAMES.map((slotName, slot) => {
    const sel = h('select', { 'aria-label': 'Course for the ' + slotName + ' slot', onchange: () => { choice[slot] = sel.value || null; problem.textContent = ''; render(); } },
      h('option', { value: '' }, 'None (the original course stays)'),
      sources.map(s => { const other = choice.some((k, i) => i !== slot && k === s.key); return h('option', { value: s.key, selected: choice[slot] === s.key, disabled: other }, s.label + (other ? ' — used in another slot' : '')); })) as HTMLSelectElement;
    return h('tr', {}, h('th', { scope: 'row' }, slotName), h('td', {}, sel));
  }));
  render();
  const save = async (): Promise<void> => {
    try {
      const entries: SetEntry[] = [], missing = new Set<string>(), used: OpenCourse[] = [];
      for (const [slot, key] of choice.entries()) {
        const s = sources.find(x => x.key === key); if (!s) continue;
        const r = await d.embed(s.course()); r.missing.forEach(m => missing.add(m));
        entries.push({ slot, course: { ...r.course, meta: { ...r.course.meta, preferredSlot: slot as 0 | 1 | 2 | 3 } } });
        if (s.oc) used.push(s.oc);
      }
      if (!entries.length) { problem.textContent = 'Choose at least one course.'; return; }
      const licences = new Set(entries.map(e => e.course.meta.licence));
      const file = safeFileName(name.value.trim() || 'course-set', '.ntmset.xml');
      download(file, courseSetToXml({ name: name.value.trim(), author: author.value.trim(), licence: licences.size === 1 ? [...licences][0]! : '', description: desc.value.trim(), courses: entries }), 'application/xml');
      for (const oc of used) store.markSaved(undefined, oc);
      dlg.close(); dlg.remove();
      announce('Saved ' + file + ' with ' + entries.length + ' course' + (entries.length === 1 ? '' : 's') + (missing.size ? '; missing: ' + [...missing].join(', ') : '') + '.');
    } catch (e) { problem.textContent = 'The set could not be saved: ' + (e as Error).message; }
  };
  const dlg = d.dialog('Save course set', [
    h('p', { class: 'small' }, 'Puts up to four courses into one file. Whoever opens it gets all of them at once, ready to export into the slots chosen here.'),
    field('Name of the set', name), field('Author', author), field('Description', desc),
    h('table', { class: 'slot-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Slot'), h('th', {}, 'Course'))), rows), problem,
  ], [['Cancel', () => {}], ['Save set', () => { void save(); return false; }, 'primary']]);
  dlg.classList.add('save-set');
}

/** The thumbnail a course brings along, if any. */
function courseThumb(c: Course): HTMLElement {
  try {
    const a = embeddedAssetMap(c).get(c.artwork.overrides[THUMBNAIL_KEY] ?? '');
    if (a) { const cv = rgbaToCanvas(pngBase64ToRgba(a.frames[0]!.png)); cv.setAttribute('aria-hidden', 'true'); return cv; }
  } catch { /* no picture */ }
  return h('span', { class: 'muted small' }, 'no picture');
}

export function openReadyMade(d: { dialog: Dialog; open: (set: CourseSet) => void; /** the "make the ROM now" control */ maker?: (set: CourseSet) => HTMLElement }): void {
  const cards = bundledSets().map(xml => {
    const set = courseSetFromXml(xml);
    return h('section', { class: 'set-card', 'data-set': set.name },
      h('h3', {}, set.name), h('p', { class: 'small' }, set.description),
      h('div', { class: 'set-courses' }, set.courses.map(({ slot, course }) => h('div', { class: 'tp-card' }, courseThumb(course), h('strong', {}, course.meta.name),
        h('div', { class: 'small muted' }, SLOT_NAMES[slot] + ' slot · par ' + course.holes.reduce((n, x) => n + x.par, 0)), h('div', { class: 'small' }, course.meta.description)))),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', onclick: () => { dlg.close(); dlg.remove(); d.open(set); } }, 'Open all ' + set.courses.length + ' courses'),
        h('span', { class: 'small muted' }, 'by ' + set.author + ' · ' + set.licence)), d.maker?.(set) ?? null);
  });
  const dlg = d.dialog('Ready-made course sets', [
    h('p', { class: 'small' }, 'Finished courses that come with the editor. They open as normal tabs: change them as you like, or make the finished ROM right here.'),
    h('div', { class: 'tp-body' }, cards)], [['Close', () => {}]]);
  dlg.classList.add('third-party', 'ready-made');
}

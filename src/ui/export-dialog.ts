/**
 * Export dialog: pick a custom course (or keep the original) for each of the four course
 * slots, see problems and the space budget, build, then download the results.
 */
import { h, replace, announce } from './dom';
import type { Store } from './store';
import type { RomSet } from '../core/rom/romset';
import type { Course } from '../core/model/course';
import { courseFromXml } from '../core/xml/course-xml';
import { listProjects, type SavedProject } from './persist';
import { download, safeFileName } from './files';
import { planSummary, SLOT_NAMES, type SlotChoice, type BuiltExport } from './export-build';
import type { BudgetRow } from './export-hooks';
import type { PipelineIssue } from '../core/pipeline';
import { runExport } from './export-run';
import { checkName } from './names';

export interface ExportDialogOptions {
  store: Store;
  rom: RomSet;
  /** jump to a hole of an open course (tab index, 0-based hole) */
  goto: (tab: number, hole: number) => void;
}

type Source = { key: string; label: string; course: () => Course; tab?: number };

const MAME_NOTE = 'MAME will report "WRONG CHECKSUMS" for the changed files and ask you to confirm. That is expected for a modified set and the game runs normally. Keep a copy of your original turfmast.zip.';
const FLASH_NOTES = [
  'The program ROM 200-p1.p1 is 2 MiB. On disk its two 1 MiB halves are in MAME order (banked half first) and every 16-bit word is byte-swapped; most EPROM programmers want the data in this same MAME file layout for a 27C160, but check your board\'s documentation.',
  'Changed sprite ROMs (200-c1.c1 / 200-c2.c2) form a pair: C1 holds the even bytes and C2 the odd bytes of each tile; always replace both together.',
  'Flash carts (Darksoft, NeoSD, MiSTer and others) use their own converters: convert the downloaded turfmast.zip with the tool for your cart, as you would any MAME set.',
  'The IPS and BPS patches apply to the original files from your own set (BPS checks this with CRC32s).',
];

export async function openExportDialog(o: ExportDialogOptions): Promise<void> {
  const { store, rom } = o;
  const saved: SavedProject[] = await listProjects().catch(() => []);
  const openIds = new Set(store.courses.map(c => c.id));
  const parsed = new Map<string, Course>();
  const sources: Source[] = [
    ...store.courses.map((oc, i): Source => ({ key: 'open:' + oc.id, label: oc.course.meta.name + ' (open tab ' + (i + 1) + ')', course: () => oc.course, tab: i })),
    ...saved.filter(p => !openIds.has(p.id)).map((p): Source => ({ key: 'saved:' + p.id, label: p.name + ' (autosaved ' + p.modified.slice(0, 10) + ')', course: () => {
      let c = parsed.get(p.id); if (!c) { c = courseFromXml(p.xml); parsed.set(p.id, c); } return c; } })),
  ];
  const choice: (string | null)[] = [null, null, null, null];
  // default: the active course goes into its preferred slot (or USA)
  const cur = store.current;
  if (cur?.set) for (const oc of store.courses) { if (oc.set?.id === cur.set.id) choice[oc.set.slot] = 'open:' + oc.id; } // a course set: all its courses
  else if (cur) choice[cur.course.meta.preferredSlot ?? 0] = 'open:' + cur.id;

  const d = h('dialog', { class: 'dlg export', 'aria-labelledby': 'exp-title' }) as HTMLDialogElement;
  const close = () => { d.close(); d.remove(); };
  const rows = h('tbody');
  const budgetBox = h('div', { class: 'budget', 'aria-live': 'polite' });
  const issuesBox = h('div');
  const resultBox = h('div');
  const prog = h('progress', { class: 'progress', max: '1', value: '0', hidden: true }) as HTMLProgressElement;
  const progText = h('small', { class: 'muted' });
  const buildBtn = h('button', { type: 'button', class: 'primary', onclick: () => void build() }, 'Build ROM set') as HTMLButtonElement;
  const sourceFor = (k: string | null | undefined) => sources.find(s => s.key === k);

  function choices(): SlotChoice[] {
    const out: SlotChoice[] = [];
    choice.forEach((k, slot) => { const s = sourceFor(k); if (s) { try { out.push({ slot, course: s.course() }); } catch (e) { announce('Could not read ' + s.label + ': ' + (e as Error).message); } } });
    return out;
  }

  function renderRows(): void {
    replace(rows, SLOT_NAMES.map((name, slot) => {
      const sel = h('select', { 'aria-label': 'Course for the ' + name + ' slot', onchange: () => { choice[slot] = sel.value === 'keep' ? null : sel.value; renderRows(); refresh(); } },
        h('option', { value: 'keep' }, 'Keep original ' + name + ' course'),
        sources.map(s => {
          const usedElsewhere = choice.some((k, i) => i !== slot && k === s.key);
          return h('option', { value: s.key, selected: choice[slot] === s.key, disabled: usedElsewhere }, s.label + (usedElsewhere ? ' — used in another slot' : ''));
        })) as HTMLSelectElement;
      const s = sourceFor(choice[slot]);
      let preview: Node = h('span', { class: 'muted small' }, 'unchanged');
      if (s) {
        try {
          const m = s.course().meta;
          const bad = !checkName(m.shortName, 'shortName').ok || !checkName(m.label, 'label').ok;
          preview = h('span', {}, h('span', { class: 'name-preview', title: 'Best-score table name' }, m.shortName.padEnd(8, ' ')), ' ',
            h('span', { class: 'name-preview', title: 'Country label (shown instead of ' + name + ')' }, m.label), bad ? h('span', { class: 'error small' }, ' fix the name in Course settings') : null);
        } catch { preview = h('span', { class: 'error small' }, 'cannot read this course'); }
      }
      return h('tr', {}, h('th', { scope: 'row' }, name), h('td', {}, sel), h('td', {}, preview));
    }));
  }

  function meter(r: BudgetRow): HTMLElement {
    const frac = r.total ? r.used / r.total : 0;
    return h('div', {}, h('div', { class: 'small' }, r.label + ': ' + r.used.toLocaleString() + ' / ' + r.total.toLocaleString() + ' ' + r.unit),
      h('div', { class: 'meter' + (r.used > r.total ? ' over' : ''), role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': String(r.total), 'aria-valuenow': String(r.used), 'aria-label': r.label },
        h('span', { style: { width: Math.min(100, frac * 100).toFixed(1) + '%' } })));
  }

  function issueList(issues: PipelineIssue[]): Node {
    if (!issues.some(i => i.level !== 'info')) return h('div', {}, h('p', { class: 'small' }, '✔ No problems found.'), issues.length ? issueItems(issues) : null);
    return issueItems(issues);
  }

  function issueItems(issues: PipelineIssue[]): Node {
    const order = { error: 0, warning: 1, info: 2 } as const;
    return h('ul', { class: 'export-issues' }, [...issues].sort((a, b) => order[a.level] - order[b.level]).slice(0, 200).map(i => {
      const s = i.slot !== undefined ? sourceFor(choice[i.slot]) : undefined;
      const text = (i.level === 'error' ? '✘ ' : i.level === 'warning' ? '⚠ ' : 'ℹ ') + i.message;
      const link = s?.tab !== undefined && i.hole !== undefined;
      return h('li', { class: i.level, 'data-code': i.code }, link ? h('button', { type: 'button', title: 'Show this hole', onclick: () => { close(); o.goto(s!.tab!, i.hole! - 1); } }, text) : text);
    }));
  }

  /** Budget meters, then the copied decorations the shared tables had no room for. */
  function budgetNodes(rows: BudgetRow[], issues: PipelineIssue[]): Node[] {
    const dropped = issues.filter(i => i.code === 'special-dropped');
    return [...rows.map(meter), ...dropped.map(i => h('p', { class: 'small warning', 'data-code': 'special-dropped' }, '⚠ ' + i.message))];
  }

  let timer = 0;
  function refresh(): void {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      const ch = choices();
      if (!ch.length) { replace(budgetBox); replace(issuesBox, h('p', { class: 'muted small' }, 'Choose a custom course for at least one slot.')); buildBtn.disabled = true; return; }
      const sum = planSummary(rom, ch);
      replace(budgetBox, budgetNodes(sum.budget, sum.issues));
      replace(issuesBox, issueList(sum.issues));
      buildBtn.disabled = !sum.ok;
    }, 60);
  }

  async function build(): Promise<void> {
    const ch = choices(); if (!ch.length) return;
    buildBtn.disabled = true; prog.hidden = false; replace(resultBox);
    let res: BuiltExport;
    try {
      res = await runExport(rom, ch, (step, f) => { prog.value = f; progText.textContent = step + '…'; });
    } catch (e) {
      progText.textContent = ''; prog.hidden = true; buildBtn.disabled = false;
      replace(resultBox, h('p', { class: 'error' }, 'Export failed: ' + (e as Error).message)); return;
    }
    prog.hidden = true; progText.textContent = ''; buildBtn.disabled = false;
    replace(issuesBox, issueList(res.issues));
    if (res.budget.length) replace(budgetBox, budgetNodes(res.budget, res.issues));
    if (!res.ok) { replace(resultBox, h('p', { class: 'error' }, 'The export could not be built; see the problems above.')); return; }
    const base = 'turfmast';
    const btn = (label: string, name: string, data: Uint8Array | string, type?: string) =>
      h('button', { type: 'button', onclick: () => download(name, data, type) }, label);
    replace(resultBox,
      h('h3', {}, 'Your ROM set is ready'),
      h('div', { class: 'downloads' },
        btn('⬇ turfmast.zip', base + '.zip', res.zip, 'application/zip'),
        res.changed.map(c => btn(c.name, c.name, c.data)),
        res.changed.flatMap(c => [c.ips ? btn(c.name + '.ips', c.name.replace(/\.[^.]+$/, '') + '.ips', c.ips) : null, btn(c.name + '.bps', c.name.replace(/\.[^.]+$/, '') + '.bps', c.bps)]),
        btn('Export profile (.xml)', safeFileName('export-profile', '.xml'), res.profileXml, 'application/xml')),
      h('p', { class: 'small' }, 'Changed files: ' + res.changed.map(c => c.name).join(', ') + '. Every other file is copied unchanged from your set.'),
      res.pipeline?.verified.length ? h('details', { class: 'small verified' }, h('summary', {}, 'Checked after building (' + res.pipeline.verified.length + ')'), h('ul', {}, res.pipeline.verified.map(v => h('li', {}, '✔ ' + v)))) : null,
      h('p', { class: 'small' }, MAME_NOTE));
    announce('Export built.');
  }

  d.append(
    h('h2', { id: 'exp-title' }, 'Export to a ROM set'),
    h('p', { class: 'small' }, 'Choose which original course each custom course replaces. Up to four custom courses can go into one export; slots you keep stay exactly as in your set.'),
    h('table', { class: 'slot-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Slot'), h('th', {}, 'Course'), h('th', {}, 'In-game name'))), rows),
    h('h3', {}, 'Space'), budgetBox,
    h('h3', {}, 'Checks'), issuesBox,
    h('div', {}, prog, ' ', progText),
    resultBox,
    h('details', { class: 'notes' }, h('summary', {}, 'Playing the result: MAME and real hardware'),
      h('p', {}, MAME_NOTE), h('ul', {}, FLASH_NOTES.map(n => h('li', {}, n)))),
    h('div', { class: 'dlg-buttons' }, h('button', { type: 'button', onclick: close }, 'Close'), buildBtn));
  d.addEventListener('cancel', () => d.remove());
  document.body.appendChild(d); d.showModal();
  renderRows(); refresh();
}

/**
 * Coach-mark overlay for a TutorialEngine: a soft spotlight with a focus ring on the control
 * the step is about, rings on the other controls it names, and a popover with the step text,
 * a task checklist and Back / Do it for me / Skip / Next / Exit. The page stays usable (the
 * overlay never takes pointer events), the popover is keyboard accessible (Left/Right arrows,
 * Escape) and changes are read out through an aria-live region. Below 720 px the popover docks
 * to the bottom of the window.
 */
import { h, replace } from './dom';
import type { TutorialEngine } from './tutorial';

export interface OverlayOptions<C> {
  /** Exit button / Escape: the host asks whether to keep the tutorial course */
  onExitRequest: () => void;
  /** a notice shown above the buttons (e.g. "you left the tutorial course") */
  notice?: (c: C) => { text: string; action?: { label: string; run: () => void } } | undefined;
}

export interface OverlayHandle {
  update(): void;
  announce(msg: string): void;
  focus(): void;
  destroy(): void;
  readonly element: HTMLElement;
}

const NARROW = 720;
const GAP = 12;

export function mountTutorialOverlay<C>(engine: TutorialEngine<C>, opts: OverlayOptions<C>): OverlayHandle {
  const spot = h('div', { class: 'tut-spot', 'aria-hidden': 'true', hidden: true });
  const rings = h('div', { class: 'tut-rings', 'aria-hidden': 'true' });
  // four dim panels around the spotlight (a huge box-shadow is not drawn by every browser)
  const dims = [0, 1, 2, 3].map(() => h('div', { class: 'tut-dim', 'aria-hidden': 'true' }));
  const live = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite', 'data-testid': 'tutorial-live' });
  const count = h('span', { class: 'tut-count' });
  const title = h('h2', { id: 'tut-title', class: 'tut-title', tabindex: '-1' });
  const body = h('div', { id: 'tut-body', class: 'tut-body' });
  const tasks = h('ul', { class: 'tut-tasks', 'aria-label': 'To do' });
  const extra = h('div', { class: 'tut-extra' });
  const msg = h('p', { class: 'tut-msg', hidden: true });
  const note = h('div', { class: 'tut-note', hidden: true });
  const backBtn = h('button', { type: 'button', class: 'small', onclick: () => engine.back() }, '← Back');
  const doBtn = h('button', { type: 'button', class: 'small', 'data-testid': 'tutorial-doit', onclick: () => void engine.doIt() }, 'Do it for me');
  const skipBtn = h('button', { type: 'button', class: 'small', onclick: () => engine.skip() }, 'Skip');
  const nextBtn = h('button', { type: 'button', class: 'small primary', 'data-testid': 'tutorial-next', onclick: () => engine.next() }, 'Next →');
  const exitBtn = h('button', { type: 'button', class: 'tut-x', 'aria-label': 'Exit tutorial', title: 'Exit tutorial (Esc)', onclick: () => opts.onExitRequest() }, '×');
  const pop = h('section', { class: 'tut-pop', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'tut-title', 'aria-describedby': 'tut-body', 'data-testid': 'tutorial' },
    h('header', { class: 'tut-head' }, count, exitBtn), title, body, tasks, extra, msg, note,
    h('footer', { class: 'tut-buttons' }, backBtn, h('span', { class: 'spacer' }), doBtn, skipBtn, nextBtn));
  pop.addEventListener('keydown', e => {
    const t = e.target as HTMLElement;
    const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT';
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); opts.onExitRequest(); }
    else if (!typing && !e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); if (engine.canNext()) engine.next(); }
    else if (!typing && !e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); engine.back(); }
  });
  const root = h('div', { class: 'tut-root' }, ...dims, spot, rings, pop, live);
  document.body.appendChild(root);

  let sig = '';
  let shownIndex = -1;
  let frame = 0;
  let marked: Element[] = [];

  function render(): void {
    if (!engine.running) return;
    const s = engine.step;
    const states = engine.taskStates();
    const done = engine.stepDone();
    const n = opts.notice?.(engine.ctx);
    const paras = engine.body();
    const actions = (s.actions ?? []).map(a => ({ a, on: a.enabled ? a.enabled(engine.ctx) : true }));
    const next = [engine.index, states.map(t => +t.done).join(''), engine.advancing, n?.text ?? '', paras.join('|'), actions.map(x => +x.on).join('')].join('#');
    if (next === sig) return;
    sig = next;
    count.textContent = 'Step ' + (engine.index + 1) + ' of ' + engine.count;
    title.textContent = s.title;
    replace(body, paras.map(p => h('p', {}, p)));
    replace(tasks, states.map(t => h('li', { class: t.done ? 'done' : '' },
      h('span', { class: 'tut-check', 'aria-hidden': 'true' }, t.done ? '✓' : '○'), ' ', t.label, h('span', { class: 'sr-only' }, t.done ? ' (done)' : ' (to do)'))));
    tasks.hidden = !states.length;
    replace(extra, actions.map(({ a, on }) => h('button', { type: 'button', class: 'small', disabled: !on, title: on ? '' : 'Load your turfmast.zip first', onclick: () => a.run(engine.ctx) }, a.label)));
    extra.hidden = !actions.length;
    msg.hidden = !(engine.advancing || (done && states.length));
    msg.textContent = engine.advancing ? '✓ Well done! Moving on…' : '✓ Done. Press Next when you are ready.';
    note.hidden = !n;
    replace(note, n ? [h('span', {}, n.text), n.action ? h('button', { type: 'button', class: 'small', onclick: n.action.run }, n.action.label) : null] : []);
    backBtn.disabled = engine.isFirst;
    doBtn.hidden = !s.doIt || done;
    skipBtn.hidden = !states.length || done;
    nextBtn.textContent = engine.isLast ? 'Finish' : 'Next →';
    nextBtn.disabled = !engine.canNext();
    nextBtn.title = nextBtn.disabled ? 'Finish the task first, or press Skip' : '';
    if (shownIndex !== engine.index) {
      shownIndex = engine.index;
      // bring the highlighted control into view (palette swatches scroll)
      const t = primaryTarget();
      t?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      focusTitleIfFree();
    }
  }

  /** move focus to the step title unless the user is typing somewhere else */
  function focusTitleIfFree(): void {
    const a = document.activeElement as HTMLElement | null;
    const typing = a && a !== document.body && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable) && !pop.contains(a);
    if (typing || document.querySelector('dialog[open]')) return;
    title.focus({ preventScroll: true });
  }

  function visible(el: Element): boolean {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    return !(el as HTMLElement).closest('[hidden]');
  }
  function targets(): Element[] {
    const out: Element[] = [];
    for (const sel of engine.step.targets ?? []) {
      let found: Element | undefined;
      try { for (const el of document.querySelectorAll(sel)) if (visible(el)) { found = el; break; } } catch { /* bad selector */ }
      if (found) out.push(found);
    }
    return out;
  }
  function primaryTarget(): Element | undefined { return targets()[0]; }

  function place(): void {
    frame = requestAnimationFrame(place);
    if (!engine.running) return;
    const list = targets();
    // highlight class on the named controls (CSS focus ring)
    for (const el of marked) if (!list.includes(el)) el.classList.remove('tut-target');
    for (const el of list) el.classList.add('tut-target');
    marked = list;
    const vw = window.innerWidth, vh = window.innerHeight;
    const primary = list[0]?.getBoundingClientRect();
    if (primary) {
      const pad = 4;
      const x = Math.max(0, primary.left - pad), y = Math.max(0, primary.top - pad);
      const w = Math.min(vw, primary.right + pad) - x, hh = Math.min(vh, primary.bottom + pad) - y;
      spot.hidden = false;
      setBox(spot, x, y, w, hh);
      setBox(dims[0]!, 0, 0, vw, y);
      setBox(dims[1]!, 0, y + hh, vw, Math.max(0, vh - y - hh));
      setBox(dims[2]!, 0, y, x, hh);
      setBox(dims[3]!, x + w, y, Math.max(0, vw - x - w), hh);
      for (const d of dims) d.hidden = false;
    } else { spot.hidden = true; for (const d of dims) d.hidden = true; }
    // rings on the other targets
    while (rings.children.length < Math.max(0, list.length - 1)) rings.appendChild(h('div', { class: 'tut-ring' }));
    while (rings.children.length > Math.max(0, list.length - 1)) rings.lastChild!.remove();
    list.slice(1).forEach((el, i) => { const r = el.getBoundingClientRect(); setBox(rings.children[i] as HTMLElement, r.left - 3, r.top - 3, r.width + 6, r.height + 6); });
    // popover
    const narrow = vw < NARROW;
    pop.classList.toggle('docked', narrow);
    if (narrow) { pop.style.left = pop.style.top = ''; return; }
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    let px: number, py: number;
    if (!primary) { px = (vw - pw) / 2; py = (vh - ph) / 2; }
    else {
      // beside a side panel rather than over it, so the rest of the palette / inspector stays visible
      const panel = list[0]!.closest('[data-tut-anchor]')?.getBoundingClientRect();
      const l = panel ? Math.min(panel.left, primary.left) : primary.left, r = panel ? Math.max(panel.right, primary.right) : primary.right;
      const right: [number, number, number] = [r + GAP, primary.top, vw - r - GAP - pw];
      const left: [number, number, number] = [l - GAP - pw, primary.top, l - GAP - pw];
      const below: [number, number, number] = [primary.left, primary.bottom + GAP, vh - primary.bottom - GAP - ph];
      const above: [number, number, number] = [primary.left, primary.top - GAP - ph, primary.top - GAP - ph];
      // controls in the top bar: below them, so the tabs stay visible
      const cands = primary.top < 60 ? [below, right, left, above] : [right, left, below, above];
      const fit = cands.find(c => c[2] >= 0);
      if (fit) { px = fit[0]; py = fit[1]; }
      else { px = primary.left + primary.width - pw - GAP; py = primary.top + GAP + 40; } // inside a large target (the map), top right
    }
    px = Math.max(8, Math.min(vw - pw - 8, px));
    py = Math.max(8, Math.min(vh - ph - 8, py));
    pop.style.left = Math.round(px) + 'px'; pop.style.top = Math.round(py) + 'px';
  }
  function setBox(el: HTMLElement, x: number, y: number, w: number, hh: number): void {
    el.style.left = Math.round(x) + 'px'; el.style.top = Math.round(y) + 'px'; el.style.width = Math.round(w) + 'px'; el.style.height = Math.round(hh) + 'px';
  }

  frame = requestAnimationFrame(place);
  render();
  return {
    element: pop,
    update: render,
    announce: (m: string) => { live.textContent = m; },
    focus: () => title.focus({ preventScroll: true }),
    destroy: () => { cancelAnimationFrame(frame); for (const el of marked) el.classList.remove('tut-target'); root.remove(); },
  };
}

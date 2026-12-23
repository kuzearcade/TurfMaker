/**
 * Tutorial step engine (no DOM): an ordered list of steps, each with optional tasks that are
 * checked against the editor state. The host calls notify() after every store change; when the
 * current step's tasks go from unfinished to finished it advances on its own after a short pause.
 * "Do it for me" runs the step's own action (through the store, so it is undoable).
 */

export interface TutorialTask<C> {
  /** shown as a checklist line */
  label: string;
  done: (c: C) => boolean;
}

export interface TutorialStep<C> {
  id: string;
  title: string;
  /** short paragraphs (plain text) */
  body: string[] | ((c: C) => string[]);
  /** CSS selectors of the controls to highlight; the first visible one gets the spotlight */
  targets?: string[];
  tasks?: TutorialTask<C>[];
  /** performs the step's tasks for the user (undoable store commands) */
  doIt?: (c: C) => void | Promise<void>;
  /** runs when the step is shown */
  enter?: (c: C) => void;
  /** false: finishing the tasks only enables Next (e.g. while the user is typing in a field) */
  autoAdvance?: boolean;
  /** extra buttons shown in the step (e.g. "Open the export dialog") */
  actions?: { label: string; run: (c: C) => void; enabled?: (c: C) => boolean }[];
}

export type TutorialStatus = 'idle' | 'running' | 'finished' | 'exited';

export interface TutorialEvents {
  /** anything visible changed (step, task state, pending advance) */
  change?: () => void;
  /** one-line message for screen readers */
  announce?: (msg: string) => void;
  /** the tutorial ended: finished the last step or exited */
  end?: (how: 'finished' | 'exited') => void;
}

export interface EngineOptions {
  /** pause between finishing a step and showing the next one (ms) */
  advanceDelay?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

export class TutorialEngine<C> {
  index = 0;
  status: TutorialStatus = 'idle';
  /** the current step's tasks were already finished when it was shown (no auto-advance) */
  private doneOnEnter = false;
  /** auto-advance timer of the current step */
  private pending: unknown = undefined;
  /** step ids finished by the user or by "Do it for me" */
  readonly completed = new Set<string>();
  readonly skipped = new Set<string>();
  private readonly delay: number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (t: unknown) => void;
  private busy = false;

  constructor(readonly steps: TutorialStep<C>[], readonly ctx: C, private events: TutorialEvents = {}, opts: EngineOptions = {}) {
    if (!steps.length) throw new Error('a tutorial needs at least one step');
    this.delay = opts.advanceDelay ?? 1200;
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? (t => clearTimeout(t as ReturnType<typeof setTimeout>));
  }

  get step(): TutorialStep<C> { return this.steps[this.index]!; }
  get count(): number { return this.steps.length; }
  get isFirst(): boolean { return this.index === 0; }
  get isLast(): boolean { return this.index === this.steps.length - 1; }
  get running(): boolean { return this.status === 'running'; }
  /** an auto-advance is scheduled */
  get advancing(): boolean { return this.pending !== undefined; }

  body(): string[] { const b = this.step.body; return typeof b === 'function' ? b(this.ctx) : b; }

  /** task states of the current step */
  taskStates(): { label: string; done: boolean }[] {
    return (this.step.tasks ?? []).map(t => ({ label: t.label, done: safe(() => t.done(this.ctx)) }));
  }
  /** the current step has no tasks, or all are finished */
  stepDone(): boolean { return this.taskStates().every(t => t.done); }
  hasTasks(): boolean { return !!this.step.tasks?.length; }
  /** Next is allowed when the step is done; Skip always moves on */
  canNext(): boolean { return this.running && this.stepDone(); }

  start(at = 0): void {
    this.status = 'running';
    this.completed.clear(); this.skipped.clear();
    this.show(Math.max(0, Math.min(this.steps.length - 1, at)));
  }

  next(): void {
    if (!this.running) return;
    if (this.stepDone()) this.completed.add(this.step.id);
    if (this.isLast) { this.finish(); return; }
    this.show(this.index + 1);
  }

  back(): void { if (this.running && !this.isFirst) this.show(this.index - 1); }

  /** move on without doing the step */
  skip(): void {
    if (!this.running) return;
    if (!this.stepDone()) this.skipped.add(this.step.id);
    if (this.isLast) { this.finish(); return; }
    this.show(this.index + 1);
  }

  goTo(i: number): void { if (this.running && i >= 0 && i < this.steps.length) this.show(i); }

  exit(): void {
    if (!this.running) return;
    this.cancelPending();
    this.status = 'exited';
    this.events.change?.();
    this.events.end?.('exited');
  }

  private finish(): void {
    this.cancelPending();
    this.status = 'finished';
    this.events.change?.();
    this.events.end?.('finished');
  }

  /** "Do it for me": run the step's action, then advance like a finished step */
  async doIt(): Promise<void> {
    const s = this.step;
    if (!this.running || !s.doIt || this.busy) return;
    this.busy = true;
    try { await s.doIt(this.ctx); }
    finally { this.busy = false; }
    if (!this.running || this.step !== s) return;
    if (this.stepDone()) this.markDone(true);
    else { this.events.announce?.('Done what could be done automatically; check the list.'); this.events.change?.(); }
  }

  /** call after every editor change: advances when the current step's tasks become finished */
  notify(): void {
    if (!this.running || this.pending !== undefined || this.busy) return;
    const done = this.stepDone();
    if (!done) { if (this.doneOnEnter) this.doneOnEnter = false; this.events.change?.(); return; }
    if (this.doneOnEnter || !this.hasTasks()) { this.events.change?.(); return; }
    this.markDone(this.step.autoAdvance !== false);
  }

  private markDone(advance: boolean): void {
    this.completed.add(this.step.id);
    this.doneOnEnter = true; // no second advance for the same step
    if (!advance) { this.events.announce?.('Step done. Press Next when you are ready.'); this.events.change?.(); return; }
    this.events.announce?.('Well done: ' + this.step.title + ' is complete.');
    const at = this.index;
    this.pending = this.setTimer(() => {
      this.pending = undefined;
      if (this.running && this.index === at) this.next();
    }, this.delay);
    this.events.change?.();
  }

  private cancelPending(): void {
    if (this.pending !== undefined) { this.clearTimer(this.pending); this.pending = undefined; }
  }

  private show(i: number): void {
    this.cancelPending();
    this.index = i;
    const s = this.step;
    safe(() => { s.enter?.(this.ctx); return true; });
    this.doneOnEnter = this.hasTasks() && this.stepDone();
    this.events.announce?.('Step ' + (i + 1) + ' of ' + this.steps.length + ': ' + s.title);
    this.events.change?.();
  }
}

function safe(fn: () => boolean): boolean { try { return fn(); } catch { return false; } }

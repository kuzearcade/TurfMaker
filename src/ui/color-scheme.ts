/**
 * Light / dark colour scheme. The preference ('auto' | 'light' | 'dark') is kept in localStorage;
 * 'auto' follows the browser/OS (prefers-color-scheme) and updates live when that changes.
 * The resolved scheme is written to <html data-scheme="light|dark"> (styles key off it) and to
 * the CSS color-scheme property (native form controls, scrollbars). index.html runs a tiny inline
 * copy of resolveScheme() before first paint so the page never flashes the wrong scheme.
 */
export type SchemePref = 'auto' | 'light' | 'dark';
export type Scheme = 'light' | 'dark';

export const SCHEME_KEY = 'ntm.colorScheme';
export const SCHEME_PREFS: readonly SchemePref[] = ['auto', 'light', 'dark'];
export const SCHEME_LABEL: Record<SchemePref, string> = { auto: 'Auto', light: 'Light', dark: 'Dark' };

interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void }

export function parsePref(v: unknown): SchemePref {
  return v === 'light' || v === 'dark' || v === 'auto' ? v : 'auto';
}
export function resolveScheme(pref: SchemePref, systemDark: boolean): Scheme {
  return pref === 'auto' ? (systemDark ? 'dark' : 'light') : pref;
}
export function nextPref(p: SchemePref): SchemePref {
  return SCHEME_PREFS[(SCHEME_PREFS.indexOf(p) + 1) % SCHEME_PREFS.length]!;
}
export function readPref(store: StorageLike | undefined = safeStorage()): SchemePref {
  try { return parsePref(store?.getItem(SCHEME_KEY)); } catch { return 'auto'; }
}
export function writePref(p: SchemePref, store: StorageLike | undefined = safeStorage()): void {
  try { store?.setItem(SCHEME_KEY, p); } catch { /* private mode / storage blocked */ }
}
function safeStorage(): StorageLike | undefined {
  try { return typeof localStorage === 'undefined' ? undefined : localStorage; } catch { return undefined; }
}

type Listener = (scheme: Scheme, pref: SchemePref) => void;
const listeners = new Set<Listener>();
let pref: SchemePref = 'auto';
let mql: MediaQueryList | undefined;
let started = false;

function systemDark(): boolean { return mql ? mql.matches : true; }

function apply(): void {
  const s = currentScheme();
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.scheme = s; root.dataset.schemePref = pref; root.style.colorScheme = s;
  }
  for (const l of [...listeners]) l(s, pref);
}

/** Read the stored preference, apply it and follow OS changes. Safe to call more than once. */
export function initColorScheme(): Scheme {
  if (!started) {
    started = true;
    pref = readPref();
    if (typeof matchMedia === 'function') {
      mql = matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => { if (pref === 'auto') apply(); };
      if (mql.addEventListener) mql.addEventListener('change', onChange); else mql.addListener?.(onChange);
    }
  }
  apply();
  return currentScheme();
}

export function currentPref(): SchemePref { return pref; }
export function currentScheme(): Scheme { return resolveScheme(pref, systemDark()); }
export function setPref(p: SchemePref): void { pref = parsePref(p); writePref(pref); apply(); }
export function onSchemeChange(l: Listener): () => void { listeners.add(l); return () => { listeners.delete(l); }; }

/** A CSS custom property's current value (for canvas drawing), with a fallback. */
export function cssVar(name: string, fallback: string): string {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/**
 * The Auto / Light / Dark toggle: one button that cycles through the three. Its accessible name
 * gives the current setting, what Auto resolves to, and what activating it does.
 */
export function schemeToggle(doc: Document = document): HTMLButtonElement {
  const b = doc.createElement('button');
  b.type = 'button'; b.className = 'scheme-btn small'; b.dataset.testid = 'scheme-toggle';
  const update = () => {
    const p = currentPref(), s = currentScheme(), n = nextPref(p);
    b.textContent = 'Colours: ' + SCHEME_LABEL[p];
    b.dataset.pref = p;
    const now = p === 'auto' ? 'Auto (following your system: ' + s + ')' : SCHEME_LABEL[p];
    b.setAttribute('aria-label', 'Colour scheme: ' + now + '. Activate to switch to ' + SCHEME_LABEL[n] + '.');
    b.title = 'Colour scheme: ' + now + '. Click for ' + SCHEME_LABEL[n] + '.';
  };
  b.addEventListener('click', () => { setPref(nextPref(currentPref())); });
  onSchemeChange(update);
  update();
  return b;
}

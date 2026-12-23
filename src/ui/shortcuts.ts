/** Keyboard shortcuts (ignored while typing in a field). */
import { isTypingTarget } from './dom';

export interface Shortcut { keys: string; label: string; run: () => void }

/** keys like "ctrl+z", "shift+?", "b", "delete", "pageup" (ctrl also matches cmd on macOS) */
export function bindShortcuts(list: Shortcut[]): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (isTypingTarget(e.target) && !(e.ctrlKey || e.metaKey)) return;
    if (document.querySelector('dialog[open]') && e.key !== 'Escape') return;
    // playtest mode owns the keyboard (arrows, Q/E, Space, R) except Ctrl shortcuts
    if (document.body.classList.contains('playtesting') && !(e.ctrlKey || e.metaKey)) return;
    const parts: string[] = [];
    if (e.ctrlKey || e.metaKey) parts.push('ctrl');
    if (e.altKey) parts.push('alt');
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
    if (e.shiftKey && e.key.length > 1) parts.push('shift');
    if (e.shiftKey && e.key.length === 1 && /[a-z]/i.test(e.key)) parts.push('shift');
    parts.push(k);
    const combo = parts.join('+');
    const s = list.find(x => x.keys.split(',').map(t => t.trim()).includes(combo));
    if (s) { e.preventDefault(); s.run(); }
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}

export function prettyKeys(keys: string): string {
  const first = keys.split(',')[0]!.trim();
  // a lone "+" is the key itself, not a separator
  const parts = first.length > 1 ? first.split('+') : [first];
  return parts.map(k => k.length <= 1 ? (k || '+').toUpperCase() : k[0]!.toUpperCase() + k.slice(1)).join('+');
}

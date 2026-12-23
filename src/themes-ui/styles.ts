/** Theme manager styles (on top of the asset UI's dialog styles). */
const CSS = `
dialog.ntm-themes { width: 980px; }
.ntm-themes .theme-list { display: flex; flex-direction: column; gap: 6px; padding: 12px 14px; max-height: 62vh; overflow: auto; }
.ntm-themes .theme-row { display: grid; grid-template-columns: 260px 1fr auto; gap: 10px; align-items: center; border: 1px solid var(--line, #2c3237); border-radius: 6px; padding: 6px 8px; background: var(--panel2, #161a1d); }
.ntm-themes .theme-row.current { border-color: var(--focus, #ffd54f); box-shadow: 0 0 0 1px var(--focus, #ffd54f); }
.ntm-themes .theme-row canvas, .ntm-themes .band-thumb { width: 256px; height: 48px; image-rendering: pixelated; background: var(--thumb-bg, #2a2f34); border-radius: 3px; display: block; }
.ntm-themes .theme-row .name { font-weight: 600; }
.ntm-themes .theme-row .actions { display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-end; max-width: 360px; }
.ntm-themes .band-preview { width: 100%; max-width: 1024px; aspect-ratio: 512 / 96; image-rendering: pixelated; border: 1px solid var(--line, #3a4046); border-radius: 4px; display: block; }
.ntm-themes .view-preview { width: 640px; max-width: 100%; aspect-ratio: 320 / 96; image-rendering: pixelated; border: 1px solid var(--line, #3a4046); border-radius: 4px; display: block; }
.ntm-themes .editor-body { display: grid; grid-template-columns: 1fr 280px; gap: 12px; padding: 12px 14px; }
.ntm-themes .drop { border: 2px dashed var(--drop-border, #46505a); border-radius: 6px; padding: 8px; position: relative; }
.ntm-themes .drop.over { border-color: var(--focus, #ffd54f); }
.ntm-themes .stats { font-size: .82rem; color: var(--muted, #b0bac3); }
@media (max-width: 900px) { .ntm-themes .editor-body { grid-template-columns: 1fr; } .ntm-themes .theme-row { grid-template-columns: 1fr; } }
`;
let injected = false;
export function injectThemeStyles(): void {
  if (injected || typeof document === 'undefined') return;
  injected = true;
  const s = document.createElement('style'); s.dataset.ntm = 'themes-ui'; s.textContent = CSS; document.head.append(s);
}

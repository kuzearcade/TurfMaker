const CSS = `
.ntm-assets dialog, dialog.ntm-assets { max-width: min(1100px, 96vw); width: 1100px; border: 1px solid var(--line, #3a4046); border-radius: 8px; background: var(--panel, #1b1f23); color: var(--fg, #e6e6e6); padding: 0; }
dialog.ntm-assets::backdrop { background: var(--backdrop, rgba(0,0,0,.55)); }
.ntm-assets header { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; border-bottom: 1px solid var(--line, #333a40); }
.ntm-assets header h2 { margin: 0; font-size: 1.05rem; }
.ntm-assets .body { display: grid; grid-template-columns: 1fr 1fr 300px; gap: 12px; padding: 12px 14px; }
.ntm-assets .col { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.ntm-assets .canvas-box { background: repeating-conic-gradient(var(--check-a, #2a2f34) 0 25%, var(--check-b, #22272b) 0 50%) 0 0 / 16px 16px; border: 1px solid var(--line, #3a4046); border-radius: 4px; min-height: 320px; display: flex; align-items: center; justify-content: center; overflow: auto; position: relative; }
.ntm-assets .canvas-box canvas { image-rendering: pixelated; cursor: crosshair; touch-action: none; }
.ntm-assets .drop-hint { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center; color: var(--muted, #9aa4ad); pointer-events: none; padding: 20px; }
.ntm-assets label { display: flex; flex-direction: column; gap: 3px; font-size: .85rem; }
.ntm-assets label.inline { flex-direction: row; align-items: center; gap: 6px; }
.ntm-assets input[type=text], .ntm-assets select { background: var(--input-bg, #111417); color: var(--fg, #e6e6e6); border: 1px solid var(--line, #3a4046); border-radius: 4px; padding: 5px 6px; }
.ntm-assets button { background: var(--panel2, #2b3238); color: var(--fg, #e6e6e6); border: 1px solid var(--line-strong, #46505a); border-radius: 4px; padding: 5px 10px; cursor: pointer; }
.ntm-assets button.primary { background: var(--accent, #2e7d32); border-color: var(--accent, #3d9a42); color: var(--on-accent, #0b1a0c); font-weight: 600; }
.ntm-assets button.danger { background: var(--danger-bg, #5c2323); border-color: var(--danger-line, #8a3434); }
.ntm-assets button[aria-pressed=true] { outline: 2px solid var(--focus, #ffd54f); }
.ntm-assets button:disabled { opacity: .5; cursor: default; }
.ntm-assets .modes, .ntm-assets .row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.ntm-assets .small { font-size: .8rem; color: var(--muted, #9aa4ad); }
.ntm-assets .errors { color: var(--text-bad, #ff8a80); font-size: .85rem; white-space: pre-line; }
.ntm-assets .warnings { color: var(--text-warn, #ffd180); font-size: .85rem; white-space: pre-line; }
.ntm-assets .budget { font-size: .85rem; background: var(--input-bg, #14181b); border: 1px solid var(--line, #333a40); border-radius: 4px; padding: 6px 8px; }
.ntm-assets footer { display: flex; justify-content: flex-end; gap: 8px; padding: 10px 14px; border-top: 1px solid var(--line, #333a40); }
.ntm-assets .swatch { display: inline-block; width: 14px; height: 14px; border: 1px solid #888; vertical-align: middle; }
.ntm-lib { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; max-height: 75vh; overflow: auto; }
.ntm-lib table { border-collapse: collapse; width: 100%; font-size: .85rem; }
.ntm-lib td, .ntm-lib th { border-bottom: 1px solid var(--line, #2c3237); padding: 4px 6px; text-align: left; vertical-align: middle; }
.ntm-lib td canvas { image-rendering: pixelated; max-width: 48px; max-height: 48px; background: var(--thumb-bg, #2a2f34); }
.ntm-lib .badge { font-size: .72rem; padding: 1px 6px; border-radius: 8px; background: var(--badge-bg, #37474f); }
.ntm-lib .badge.valid { background: var(--badge-good, #2e7d32); color: var(--badge-fg, #fff); } .ntm-lib .badge.invalid { background: var(--badge-bad, #b71c1c); color: var(--badge-fg, #fff); }
.ntm-lib .status { min-height: 1.2em; font-size: .85rem; }
.ntm-lib .status.error { color: var(--text-bad, #ff8a80); }
.ntm-assets [hidden] { display: none !important; }
@media (max-width: 900px) { .ntm-assets .body { grid-template-columns: 1fr; } }
`;
let injected = false;
export function injectAssetStyles(): void {
  if (injected || typeof document === 'undefined') return;
  injected = true;
  const s = document.createElement('style'); s.dataset.ntm = 'assets-ui'; s.textContent = CSS; document.head.append(s);
}

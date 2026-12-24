/**
 * Drop-down menus made of <details>: the browser only closes them when their own button is clicked again, so
 * this closes an open menu on a click or focus anywhere else, on Escape, and when another menu opens.
 */
export function bindMenus(menus: readonly HTMLDetailsElement[], doc: Document = document): () => void {
  const closeOutside = (e: Event) => { for (const m of menus) if (m.open && !(e.target instanceof Node && m.contains(e.target))) m.open = false; };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || doc.querySelector('dialog[open]')) return;
    const open = menus.filter(m => m.open); if (!open.length) return;
    // only the menu: Escape also clears the selection on the map
    e.preventDefault(); e.stopPropagation();
    for (const m of open) m.open = false;
    open[0]!.querySelector('summary')?.focus();
  };
  // capture: the map and the dialogs may stop these events
  doc.addEventListener('pointerdown', closeOutside, true);
  doc.addEventListener('focusin', closeOutside, true);
  doc.addEventListener('keydown', onKey, true);
  return () => {
    doc.removeEventListener('pointerdown', closeOutside, true);
    doc.removeEventListener('focusin', closeOutside, true);
    doc.removeEventListener('keydown', onKey, true);
  };
}

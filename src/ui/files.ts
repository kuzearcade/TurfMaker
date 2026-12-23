/** File open/save helpers (no network: Blob URLs and file pickers only). */
export function download(name: string, data: string | Uint8Array, type = 'application/octet-stream'): void {
  const part: BlobPart = typeof data === 'string' ? data : data.slice().buffer;
  const url = URL.createObjectURL(new Blob([part], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function pickFile(accept: string): Promise<File | undefined> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept; input.style.display = 'none';
    input.addEventListener('change', () => { resolve(input.files?.[0]); input.remove(); });
    input.addEventListener('cancel', () => { resolve(undefined); input.remove(); });
    document.body.appendChild(input); input.click();
  });
}

/** Make an element accept dropped files; calls onFile with the first one. */
export function dropZone(el: HTMLElement, onFile: (f: File) => void): void {
  el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('drag'); });
  el.addEventListener('dragleave', () => el.classList.remove('drag'));
  el.addEventListener('drop', e => {
    e.preventDefault(); el.classList.remove('drag');
    const f = e.dataTransfer?.files?.[0];
    if (f) onFile(f);
  });
}

export function safeFileName(s: string, ext: string): string {
  const base = s.trim().replace(/[^A-Za-z0-9._ -]+/g, '').replace(/\s+/g, '-').slice(0, 60) || 'course';
  return base + ext;
}

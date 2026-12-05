/** A filename that is safe on iPadOS Files, macOS and Windows. */
export function safeFileName(name: string, extension: string): string {
  const base =
    name
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || 'NoteForge';
  return `${base}.${extension}`;
}

/**
 * Saves a file via a temporary <a download>. On iPad Safari this shows the
 * download prompt and the file lands in Files › Downloads.
 */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  // Safari needs the URL to stay alive a little after the click.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

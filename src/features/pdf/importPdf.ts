import { loadPdfJs, openPdf, PdfViewerUnavailableError } from './pdfjs';

export type PdfImportReason = 'not-pdf' | 'too-large' | 'password' | 'corrupt' | 'empty' | 'viewer';

export class PdfImportError extends Error {
  constructor(
    readonly reason: PdfImportReason,
    message: string,
  ) {
    super(message);
    this.name = 'PdfImportError';
  }
}

/** Above this, IndexedDB quota and iPad memory get risky. */
export const MAX_PDF_BYTES = 200 * 1024 * 1024;

const MESSAGES: Record<PdfImportReason, string> = {
  'not-pdf': 'That file isn’t a PDF.',
  'too-large': 'That PDF is larger than 200 MB, too big to store on this device.',
  password: 'That PDF is password-protected. Remove the password and import it again.',
  corrupt: 'That PDF looks damaged and couldn’t be opened.',
  empty: 'That PDF has no pages.',
  viewer: new PdfViewerUnavailableError().message,
};

export function pdfImportError(reason: PdfImportReason): PdfImportError {
  return new PdfImportError(reason, MESSAGES[reason]);
}

/** PDFs start with "%PDF-", though the spec tolerates junk before it in the first 1 KB. */
export function hasPdfHeader(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length - 5, 1024);
  for (let i = 0; i <= limit; i++) {
    if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46 && bytes[i + 4] === 0x2d) {
      return true;
    }
  }
  return false;
}

/** Cheap checks before handing the file to pdf.js. */
export function precheckPdf(data: ArrayBuffer): PdfImportReason | null {
  if (data.byteLength > MAX_PDF_BYTES) return 'too-large';
  if (data.byteLength < 8 || !hasPdfHeader(new Uint8Array(data, 0, Math.min(data.byteLength, 1100)))) return 'not-pdf';
  return null;
}

/** Maps pdf.js load failures to import reasons. */
export function reasonForPdfJsError(e: unknown): PdfImportReason {
  const name = (e as { name?: string } | null)?.name;
  if (name === 'PasswordException') return 'password';
  return 'corrupt';
}

export interface PdfInfo {
  pageCount: number;
  /** Displayed page sizes in points (rotation applied), as pdf.js shows them. */
  pages: { width: number; height: number }[];
}

/** Validates a PDF and reads its page sizes with pdf.js. */
export async function readPdfInfo(data: ArrayBuffer): Promise<PdfInfo> {
  const pre = precheckPdf(data);
  if (pre) throw pdfImportError(pre);
  // Separate "the viewer didn't load" from "this file is broken" so the message is right.
  try {
    await loadPdfJs();
  } catch {
    throw pdfImportError('viewer');
  }
  let doc;
  try {
    doc = await openPdf(data);
  } catch (e) {
    throw pdfImportError(reasonForPdfJsError(e));
  }
  try {
    if (doc.numPages === 0) throw pdfImportError('empty');
    const pages: PdfInfo['pages'] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      pages.push({ width: vp.width, height: vp.height });
      page.cleanup();
    }
    return { pageCount: doc.numPages, pages };
  } catch (e) {
    if (e instanceof PdfImportError) throw e;
    throw pdfImportError('corrupt');
  } finally {
    void doc.loadingTask.destroy();
  }
}

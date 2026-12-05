import type { PDFDocumentProxy } from 'pdfjs-dist';

type PdfJs = typeof import('pdfjs-dist');

let loader: Promise<PdfJs> | null = null;

/** Thrown when the PDF viewer code itself can't be loaded (offline before first use, or mid-update). */
export class PdfViewerUnavailableError extends Error {
  constructor(cause?: unknown) {
    super('The PDF viewer couldn’t load. Check your internet connection, then close and reopen NoteForge.', { cause });
    this.name = 'PdfViewerUnavailableError';
  }
}

/**
 * Loads pdf.js (~1 MB) on first use so the library and plain notebooks stay light.
 *
 * Uses the "legacy" build: the default build needs very recent browser features
 * (URL.parse, Uint8Array.toHex, Float16Array…) that older iPadOS Safari lacks, so
 * PDFs would silently fail to open there. The legacy build includes polyfills.
 */
export function loadPdfJs(): Promise<PdfJs> {
  loader ??= Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]).then(
    ([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib as unknown as PdfJs;
    },
    (e: unknown) => {
      loader = null; // allow a retry later (e.g. once back online)
      throw new PdfViewerUnavailableError(e);
    },
  );
  return loader;
}

/** Opens a PDF. The bytes are copied because pdf.js transfers (detaches) its input to the worker. */
export async function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  const lib = await loadPdfJs();
  const base = `${import.meta.env.BASE_URL}pdfjs/`;
  return lib.getDocument({
    data: new Uint8Array(data.slice(0)),
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
  }).promise;
}

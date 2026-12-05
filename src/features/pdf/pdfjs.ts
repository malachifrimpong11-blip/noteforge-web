import type { PDFDocumentProxy } from 'pdfjs-dist';

type PdfJs = typeof import('pdfjs-dist');

let loader: Promise<PdfJs> | null = null;

/** Loads pdf.js (~1 MB) on first use so the library and plain notebooks stay light. */
export function loadPdfJs(): Promise<PdfJs> {
  loader ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(
    ([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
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

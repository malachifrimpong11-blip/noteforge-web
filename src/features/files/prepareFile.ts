import type { UploadFile } from '../../storage';
import { PdfImportError, readPdfInfo } from '../pdf/importPdf';

export type FileKind = 'pdf' | 'image' | 'unsupported';

const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'avif', 'bmp'];

/** What the file picker accepts. Extensions too, because iPadOS Files sometimes sends no MIME type. */
export const UPLOAD_ACCEPT = ['application/pdf', 'image/*', '.pdf', ...IMAGE_EXTENSIONS.map((e) => `.${e}`)].join(',');

export const MAX_IMAGE_BYTES = 50 * 1024 * 1024;

export function extensionOf(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name);
  return m ? m[1]!.toLowerCase() : '';
}

/** Decides how to open a file, by MIME type first and extension second. */
export function classifyFile(file: { name: string; type: string }): FileKind {
  const type = file.type.toLowerCase();
  const ext = extensionOf(file.name);
  if (type === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (type.startsWith('image/') && type !== 'image/svg+xml') return 'image';
  if (!type && IMAGE_EXTENSIONS.includes(ext)) return 'image';
  if (IMAGE_EXTENSIONS.includes(ext) && type === 'application/octet-stream') return 'image';
  return 'unsupported';
}

export class UploadError extends Error {
  constructor(
    readonly fileName: string,
    message: string,
  ) {
    super(message);
    this.name = 'UploadError';
  }
}

/** Explains how to get an unsupported file into NoteForge. */
export function unsupportedMessage(fileName: string): string {
  const ext = extensionOf(fileName);
  const app: Record<string, string> = {
    doc: 'Word',
    docx: 'Word',
    pages: 'Pages',
    ppt: 'PowerPoint',
    pptx: 'PowerPoint',
    key: 'Keynote',
    xls: 'Excel',
    xlsx: 'Excel',
    numbers: 'Numbers',
  };
  const from = app[ext];
  if (from) {
    return `“${fileName}” is a ${from} file. Export it as a PDF from ${from} (on iPad: Share › Print, then Share › Save to Files), then upload the PDF.`;
  }
  return `“${fileName}” can’t be opened here. Upload PDFs or images (JPEG, PNG, HEIC, WebP, GIF).`;
}

/** Reads an image's displayed size (EXIF rotation applied), which also proves the browser can show it. */
export async function decodeImageSize(blob: Blob): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      const size = { width: bmp.width, height: bmp.height };
      bmp.close();
      return size;
    } catch {
      // Fall through: Safari decodes some formats (HEIC) only through <img>.
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Reads an uploaded file into something storage can save: PDF page sizes via
 * pdf.js, or an image's pixel size. Throws UploadError with a user-facing
 * message for anything that can't be opened.
 */
export async function prepareFile(
  file: File,
  decode: (blob: Blob) => Promise<{ width: number; height: number }> = decodeImageSize,
): Promise<UploadFile> {
  const kind = classifyFile(file);
  if (kind === 'unsupported') throw new UploadError(file.name, unsupportedMessage(file.name));

  if (kind === 'pdf') {
    const data = await file.arrayBuffer();
    try {
      const info = await readPdfInfo(data);
      return { kind: 'pdf', fileName: file.name, data, pages: info.pages };
    } catch (e) {
      const message =
        e instanceof PdfImportError
          ? e.reason === 'viewer'
            ? e.message
            : e.message.replace(/^That (file|PDF)/, `“${file.name}”`)
          : 'Couldn’t read that PDF.';
      throw new UploadError(file.name, message);
    }
  }

  if (file.size > MAX_IMAGE_BYTES) {
    throw new UploadError(file.name, `“${file.name}” is larger than 50 MB. Try a smaller copy of the image.`);
  }
  const data = await file.arrayBuffer();
  const ext = extensionOf(file.name);
  const mimeType = file.type || (ext === 'jpg' ? 'image/jpeg' : `image/${ext}`);
  let size: { width: number; height: number };
  try {
    size = await decode(new Blob([data], { type: mimeType }));
  } catch {
    const heic = ext === 'heic' || ext === 'heif' || mimeType.includes('heic') || mimeType.includes('heif');
    throw new UploadError(
      file.name,
      heic
        ? `This browser can’t open HEIC photos like “${file.name}”. Safari on iPad can; elsewhere, save it as JPEG first.`
        : `“${file.name}” looks damaged and couldn’t be opened.`,
    );
  }
  if (size.width < 1 || size.height < 1) throw new UploadError(file.name, `“${file.name}” has no pixels.`);
  return { kind: 'image', fileName: file.name, mimeType, data, pixelWidth: size.width, pixelHeight: size.height };
}

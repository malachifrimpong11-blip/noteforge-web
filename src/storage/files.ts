import { COVER_COLORS } from '../models/defaults';
import { newId } from '../models/ids';
import type { Id, ImageAsset, NoteDocument, Page, PdfAsset } from '../models/types';
import { allTables, cleanName, must, type RepoContext } from './context';
import { normalizeTags } from './documents';
import { guard, InvalidOperationError } from './errors';
import { insertAfter } from './pages';

/** An uploaded file after the browser has read it (see features/files/prepareFile). */
export type UploadFile =
  | {
      kind: 'pdf';
      fileName: string;
      data: ArrayBuffer;
      /** Displayed page sizes in points (rotation applied), in order. */
      pages: { width: number; height: number }[];
    }
  | {
      kind: 'image';
      fileName: string;
      mimeType: string;
      data: ArrayBuffer;
      pixelWidth: number;
      pixelHeight: number;
    };

export interface CreateFromFileOptions {
  title?: string;
  folderId?: Id | null;
  tags?: string[];
}

/** Images become pages with their longer side as long as an A4 page, so ink widths feel the same everywhere. */
export const IMAGE_PAGE_LONG_SIDE = 842;

export function imagePageSize(pixelWidth: number, pixelHeight: number): { width: number; height: number } {
  const w = Math.max(1, pixelWidth);
  const h = Math.max(1, pixelHeight);
  const scale = IMAGE_PAGE_LONG_SIDE / Math.max(w, h);
  return { width: Math.round(w * scale * 100) / 100, height: Math.round(h * scale * 100) / 100 };
}

/** "Lecture 3.final.PDF" -> "Lecture 3.final". */
export function titleFromFileName(fileName: string): string {
  return fileName.replace(/\.[a-z0-9]{1,5}$/i, '').trim();
}

interface BuiltFile {
  pages: Page[];
  pdf?: { asset: PdfAsset; data: ArrayBuffer };
  image?: { asset: ImageAsset; data: ArrayBuffer };
}

function buildPages(file: UploadFile, documentId: Id, t: number): BuiltFile {
  if (file.kind === 'pdf') {
    if (file.pages.length === 0) throw new InvalidOperationError('This PDF has no pages');
    const asset: PdfAsset = {
      id: newId(),
      documentId,
      fileName: file.fileName,
      sizeBytes: file.data.byteLength,
      pageCount: file.pages.length,
      createdAt: t,
    };
    const pages: Page[] = file.pages.map((size, i) => ({
      id: newId(),
      documentId,
      width: size.width,
      height: size.height,
      background: { kind: 'pdf', pdfId: asset.id, pdfPageIndex: i },
      createdAt: t,
      updatedAt: t,
    }));
    return { pages, pdf: { asset, data: file.data } };
  }
  const asset: ImageAsset = {
    id: newId(),
    documentId,
    fileName: file.fileName,
    mimeType: file.mimeType,
    pixelWidth: file.pixelWidth,
    pixelHeight: file.pixelHeight,
    sizeBytes: file.data.byteLength,
    createdAt: t,
  };
  const page: Page = {
    id: newId(),
    documentId,
    ...imagePageSize(file.pixelWidth, file.pixelHeight),
    background: { kind: 'image', imageId: asset.id },
    createdAt: t,
    updatedAt: t,
  };
  return { pages: [page], image: { asset, data: file.data } };
}

export class FilesRepo {
  constructor(private readonly ctx: RepoContext) {}

  /**
   * Creates a document from an uploaded file: one page per PDF page, or one
   * page for an image. New pages added later default to lined paper, for notes
   * alongside the file.
   */
  createDocument(file: UploadFile, opts: CreateFromFileOptions = {}): Promise<NoteDocument> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', allTables(db), async () => {
        const folderId = opts.folderId ?? null;
        if (folderId !== null) must(await db.folders.get(folderId), 'Folder', folderId);
        const t = this.ctx.now();
        const docId = newId();
        const built = buildPages(file, docId, t);
        const first = built.pages[0]!;
        const doc: NoteDocument = {
          id: docId,
          title: cleanName(opts.title || titleFromFileName(file.fileName) || 'Uploaded file', 'Document'),
          kind: file.kind,
          folderId,
          layout: file.kind === 'pdf' ? 'continuous' : 'paged',
          paper: { size: 'letter', orientation: first.width > first.height ? 'landscape' : 'portrait' },
          defaultTemplate: 'lined',
          pageIds: built.pages.map((p) => p.id),
          tags: normalizeTags(opts.tags ?? []),
          coverColor: file.kind === 'pdf' ? COVER_COLORS[1] : COVER_COLORS[2],
          createdAt: t,
          updatedAt: t,
          lastOpenedAt: null,
        };
        await db.documents.add(doc);
        await this.storeAssets(built);
        await db.pages.bulkAdd(built.pages);
        return doc;
      }),
    );
  }

  /**
   * Inserts a file's pages into an existing document after `afterPageId` (or at
   * the end). In a divided notebook they join that page's section, or `sectionId`.
   */
  insertPages(documentId: Id, file: UploadFile, afterPageId?: Id, sectionId?: Id | null): Promise<Page[]> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', allTables(db), async () => {
        const doc = must(await db.documents.get(documentId), 'Document', documentId);
        const t = this.ctx.now();
        const built = buildPages(file, documentId, t);
        const section = sectionId !== undefined ? sectionId : afterPageId ? ((await db.pages.get(afterPageId))?.sectionId ?? null) : null;
        if (section) for (const p of built.pages) p.sectionId = section;
        await this.storeAssets(built);
        await db.pages.bulkAdd(built.pages);
        let pageIds = doc.pageIds;
        let anchor = afterPageId;
        for (const p of built.pages) {
          pageIds = insertAfter(pageIds, p.id, anchor);
          anchor = p.id;
        }
        await db.documents.update(documentId, { pageIds, updatedAt: t });
        return built.pages;
      }),
    );
  }

  getImage(imageId: Id): Promise<ImageAsset> {
    return guard(async () => must(await this.ctx.db.images.get(imageId), 'Image', imageId));
  }

  /** The image's original bytes as a Blob (for drawing, export and download). */
  getImageBlob(imageId: Id): Promise<Blob> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('r', [db.images, db.imageData], async () => {
        const asset = must(await db.images.get(imageId), 'Image', imageId);
        const data = must(await db.imageData.get(imageId), 'Image data', imageId);
        return new Blob([data.data], { type: asset.mimeType });
      }),
    );
  }

  /** Every file uploaded into a document, in upload order (PDFs and images). */
  listForDocument(documentId: Id): Promise<{ id: Id; kind: 'pdf' | 'image'; fileName: string; createdAt: number }[]> {
    const { db } = this.ctx;
    return guard(async () => {
      const pdfs = await db.pdfs.where('documentId').equals(documentId).toArray();
      const images = await db.images.where('documentId').equals(documentId).toArray();
      return [
        ...pdfs.map((p) => ({ id: p.id, kind: 'pdf' as const, fileName: p.fileName, createdAt: p.createdAt })),
        ...images.map((i) => ({ id: i.id, kind: 'image' as const, fileName: i.fileName, createdAt: i.createdAt })),
      ].sort((a, b) => a.createdAt - b.createdAt);
    });
  }

  /** The original uploaded file, for "Download original". */
  getOriginal(kind: 'pdf' | 'image', id: Id): Promise<{ fileName: string; blob: Blob }> {
    const { db } = this.ctx;
    return guard(async () => {
      if (kind === 'image') {
        const asset = must(await db.images.get(id), 'Image', id);
        return { fileName: asset.fileName, blob: await this.getImageBlob(id) };
      }
      const asset = must(await db.pdfs.get(id), 'PDF', id);
      const data = must(await db.pdfData.get(id), 'PDF data', id);
      return { fileName: asset.fileName, blob: new Blob([data.data], { type: 'application/pdf' }) };
    });
  }

  private async storeAssets(built: BuiltFile): Promise<void> {
    const { db } = this.ctx;
    if (built.pdf) {
      await db.pdfs.add(built.pdf.asset);
      await db.pdfData.add({ pdfId: built.pdf.asset.id, data: built.pdf.data });
    }
    if (built.image) {
      await db.images.add(built.image.asset);
      await db.imageData.add({ imageId: built.image.asset.id, data: built.image.data });
    }
  }
}

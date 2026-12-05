import { COVER_COLORS } from '../models/defaults';
import { newId } from '../models/ids';
import { DEFAULT_PAPER, pageDimensions } from '../models/paper';
import type {
  AudioClip,
  Id,
  ImageAsset,
  PageBackground,
  LayoutMode,
  NoteDocument,
  Page,
  PageTemplate,
  PaperSpec,
  PdfAsset,
} from '../models/types';
import type { StrokeRecord } from '../models/strokeCodec';
import { allTables, cleanName, deleteDocumentsCascade, must, type RepoContext } from './context';
import { guard } from './errors';
import { FilesRepo } from './files';

export interface CreateNotebookInput {
  title?: string;
  folderId?: Id | null;
  layout?: LayoutMode;
  paper?: PaperSpec;
  template?: PageTemplate;
  coverColor?: string;
  tags?: string[];
}

export interface ImportPdfInput {
  title?: string;
  folderId?: Id | null;
  fileName: string;
  /** The original PDF bytes. */
  data: ArrayBuffer;
  /** Page sizes in points as displayed (rotation applied), in page order. */
  pages: { width: number; height: number }[];
  tags?: string[];
}

export type DocumentPatch = Partial<
  Pick<NoteDocument, 'layout' | 'defaultTemplate' | 'coverColor' | 'paper'>
>;

export class DocumentRepo {
  constructor(private readonly ctx: RepoContext) {}

  get(id: Id): Promise<NoteDocument> {
    return guard(async () => must(await this.ctx.db.documents.get(id), 'Document', id));
  }

  listAll(): Promise<NoteDocument[]> {
    return guard(async () => sortByUpdated(await this.ctx.db.documents.toArray()));
  }

  /** Documents directly inside `folderId` (null = top level), newest first. */
  listInFolder(folderId: Id | null): Promise<NoteDocument[]> {
    return guard(async () =>
      sortByUpdated(await this.ctx.db.documents.filter((d) => d.folderId === folderId).toArray()),
    );
  }

  listByTag(tag: string): Promise<NoteDocument[]> {
    return guard(async () =>
      sortByUpdated(await this.ctx.db.documents.where('tags').equals(normalizeTag(tag)).toArray()),
    );
  }

  /** Most recently opened documents. */
  listRecent(limit = 12): Promise<NoteDocument[]> {
    return guard(async () => {
      const docs = await this.ctx.db.documents.orderBy('lastOpenedAt').reverse().limit(limit).toArray();
      return docs.filter((d) => d.lastOpenedAt !== null);
    });
  }

  allTags(): Promise<string[]> {
    return guard(async () => {
      const keys = await this.ctx.db.documents.orderBy('tags').uniqueKeys();
      return keys.map(String).sort();
    });
  }

  /** Creates a notebook with a single blank page. */
  createNotebook(input: CreateNotebookInput = {}): Promise<NoteDocument> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', [db.folders, db.documents, db.pages], async () => {
        const folderId = input.folderId ?? null;
        if (folderId !== null) must(await db.folders.get(folderId), 'Folder', folderId);
        const t = this.ctx.now();
        const paper = input.paper ?? DEFAULT_PAPER;
        const template = input.template ?? 'lined';
        const docId = newId();
        const page: Page = {
          id: newId(),
          documentId: docId,
          ...pageDimensions(paper),
          background: { kind: 'template', template },
          createdAt: t,
          updatedAt: t,
        };
        const doc: NoteDocument = {
          id: docId,
          title: cleanName(input.title ?? 'Untitled', 'Document'),
          kind: 'notebook',
          folderId,
          layout: input.layout ?? 'paged',
          paper,
          defaultTemplate: template,
          pageIds: [page.id],
          tags: normalizeTags(input.tags ?? []),
          coverColor: input.coverColor ?? COVER_COLORS[0],
          createdAt: t,
          updatedAt: t,
          lastOpenedAt: null,
        };
        await db.documents.add(doc);
        await db.pages.add(page);
        return doc;
      }),
    );
  }

  /**
   * Creates a PDF-backed document: stores the file once and adds one page per
   * PDF page, sized from the PDF (rotation already applied), so ink is drawn in
   * the PDF's own point coordinates.
   */
  importPdf(input: ImportPdfInput): Promise<NoteDocument> {
    const opts = {
      folderId: input.folderId ?? null,
      ...(input.title ? { title: input.title } : {}),
      ...(input.tags ? { tags: input.tags } : {}),
    };
    return new FilesRepo(this.ctx).createDocument(
      { kind: 'pdf', fileName: input.fileName, data: input.data, pages: input.pages },
      opts,
    );
  }

  rename(id: Id, title: string): Promise<void> {
    return this.patchRaw(id, { title: cleanName(title, 'Document') });
  }

  update(id: Id, patch: DocumentPatch): Promise<void> {
    return this.patchRaw(id, patch);
  }

  setTags(id: Id, tags: string[]): Promise<void> {
    return this.patchRaw(id, { tags: normalizeTags(tags) });
  }

  move(id: Id, folderId: Id | null): Promise<void> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', [db.folders, db.documents], async () => {
        if (folderId !== null) must(await db.folders.get(folderId), 'Folder', folderId);
        await this.patchRaw(id, { folderId });
      }),
    );
  }

  /** Records that the document was opened, for the Recents list. Does not bump updatedAt. */
  markOpened(id: Id): Promise<void> {
    return guard(async () => {
      const n = await this.ctx.db.documents.update(id, { lastOpenedAt: this.ctx.now() });
      if (n === 0) must(undefined, 'Document', id);
    });
  }

  delete(id: Id): Promise<void> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', allTables(db), async () => {
        must(await db.documents.get(id), 'Document', id);
        await deleteDocumentsCascade(db, [id]);
      }),
    );
  }

  /**
   * Deep copy: pages, strokes, PDF backgrounds and audio clips all get new ids,
   * and every reference between them is remapped to the copies.
   */
  duplicate(id: Id): Promise<NoteDocument> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', allTables(db), async () => {
        const src = must(await db.documents.get(id), 'Document', id);
        const t = this.ctx.now();
        const docId = newId();

        const pdfMap = new Map<Id, Id>();
        const pdfs = await db.pdfs.where('documentId').equals(id).toArray();
        for (const pdf of pdfs) {
          const copy: PdfAsset = { ...pdf, id: newId(), documentId: docId, createdAt: t };
          pdfMap.set(pdf.id, copy.id);
          const data = await db.pdfData.get(pdf.id);
          await db.pdfs.add(copy);
          if (data) await db.pdfData.add({ pdfId: copy.id, data: data.data.slice(0) });
        }

        const imageMap = new Map<Id, Id>();
        const images = await db.images.where('documentId').equals(id).toArray();
        for (const image of images) {
          const copy: ImageAsset = { ...image, id: newId(), documentId: docId, createdAt: t };
          imageMap.set(image.id, copy.id);
          const data = await db.imageData.get(image.id);
          await db.images.add(copy);
          if (data) await db.imageData.add({ imageId: copy.id, data: data.data.slice(0) });
        }

        const pageMap = new Map<Id, Id>();
        const pages = await db.pages.where('documentId').equals(id).toArray();
        const pageCopies: Page[] = pages.map((p) => {
          const copyId = newId();
          pageMap.set(p.id, copyId);
          const bg = p.background;
          const background: PageBackground =
            bg.kind === 'pdf'
              ? { ...bg, pdfId: pdfMap.get(bg.pdfId) ?? bg.pdfId }
              : bg.kind === 'image'
                ? { ...bg, imageId: imageMap.get(bg.imageId) ?? bg.imageId }
                : bg;
          return { ...p, id: copyId, documentId: docId, background, createdAt: t, updatedAt: t };
        });

        const clipMap = new Map<Id, Id>();
        const clips = await db.audioClips.where('documentId').equals(id).toArray();
        for (const clip of clips) {
          const copy: AudioClip = {
            ...clip,
            id: newId(),
            documentId: docId,
            pageId: clip.pageId === null ? null : (pageMap.get(clip.pageId) ?? null),
          };
          clipMap.set(clip.id, copy.id);
          const data = await db.audioData.get(clip.id);
          await db.audioClips.add(copy);
          if (data) await db.audioData.add({ clipId: copy.id, data: data.data.slice(0) });
        }

        const strokes = await db.strokes.where('documentId').equals(id).toArray();
        const strokeCopies: StrokeRecord[] = strokes.map((s) => ({
          ...s,
          id: newId(),
          documentId: docId,
          pageId: pageMap.get(s.pageId) ?? s.pageId,
          points: s.points.slice(),
          audioClipId: s.audioClipId === null ? null : (clipMap.get(s.audioClipId) ?? null),
          audioOffsetMs: s.audioClipId !== null && clipMap.has(s.audioClipId) ? s.audioOffsetMs : null,
        }));

        const doc: NoteDocument = {
          ...src,
          id: docId,
          title: `${src.title} copy`,
          pageIds: src.pageIds.map((pid) => pageMap.get(pid)).filter((x): x is Id => x !== undefined),
          tags: [...src.tags],
          createdAt: t,
          updatedAt: t,
          lastOpenedAt: null,
        };
        await db.documents.add(doc);
        await db.pages.bulkAdd(pageCopies);
        await db.strokes.bulkAdd(strokeCopies);
        return doc;
      }),
    );
  }

  private patchRaw(id: Id, patch: Partial<NoteDocument>): Promise<void> {
    return guard(async () => {
      const n = await this.ctx.db.documents.update(id, { ...patch, updatedAt: this.ctx.now() });
      if (n === 0) must(undefined, 'Document', id);
    });
  }
}

export function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase().replace(/\s+/g, '-');
}

export function normalizeTags(tags: string[]): string[] {
  return [...new Set(tags.map(normalizeTag).filter(Boolean))].sort();
}

function sortByUpdated(docs: NoteDocument[]): NoteDocument[] {
  return docs.sort((a, b) => b.updatedAt - a.updatedAt);
}

import { newId } from '../models/ids';
import type { Id, PdfAsset } from '../models/types';
import { must, type RepoContext } from './context';
import { guard } from './errors';

export interface SavePdfInput {
  documentId: Id;
  fileName: string;
  pageCount: number;
  data: ArrayBuffer;
}

export class PdfRepo {
  constructor(private readonly ctx: RepoContext) {}

  get(id: Id): Promise<PdfAsset> {
    return guard(async () => must(await this.ctx.db.pdfs.get(id), 'PDF', id));
  }

  listForDocument(documentId: Id): Promise<PdfAsset[]> {
    return guard(() => this.ctx.db.pdfs.where('documentId').equals(documentId).toArray());
  }

  save(input: SavePdfInput): Promise<PdfAsset> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', [db.documents, db.pdfs, db.pdfData], async () => {
        must(await db.documents.get(input.documentId), 'Document', input.documentId);
        const asset: PdfAsset = {
          id: newId(),
          documentId: input.documentId,
          fileName: input.fileName,
          sizeBytes: input.data.byteLength,
          pageCount: input.pageCount,
          createdAt: this.ctx.now(),
        };
        await db.pdfs.add(asset);
        await db.pdfData.add({ pdfId: asset.id, data: input.data });
        return asset;
      }),
    );
  }

  getData(id: Id): Promise<ArrayBuffer> {
    return guard(async () => must(await this.ctx.db.pdfData.get(id), 'PDF data', id).data);
  }
}

import { describe, expect, it } from 'vitest';
import type { Page } from '../../models/types';
import { imagePageSize, IMAGE_PAGE_LONG_SIDE, titleFromFileName } from '../../storage';
import { combineProviders, fitWithin, MAX_IMAGE_SIDE } from './ImageCache';
import { classifyFile, extensionOf, MAX_IMAGE_BYTES, prepareFile, UploadError, unsupportedMessage } from './prepareFile';

describe('file detection', () => {
  it('recognises PDFs and images by MIME type or extension', () => {
    expect(classifyFile({ name: 'slides.pdf', type: 'application/pdf' })).toBe('pdf');
    expect(classifyFile({ name: 'SLIDES.PDF', type: '' })).toBe('pdf'); // iPad Files can omit the type
    expect(classifyFile({ name: 'board.jpg', type: 'image/jpeg' })).toBe('image');
    expect(classifyFile({ name: 'IMG_0042.HEIC', type: '' })).toBe('image');
    expect(classifyFile({ name: 'scan.png', type: 'application/octet-stream' })).toBe('image');
    expect(classifyFile({ name: 'photo.webp', type: 'image/webp' })).toBe('image');
  });

  it('rejects documents it cannot draw on, including SVG', () => {
    expect(classifyFile({ name: 'essay.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })).toBe(
      'unsupported',
    );
    expect(classifyFile({ name: 'logo.svg', type: 'image/svg+xml' })).toBe('unsupported');
    expect(classifyFile({ name: 'notes.txt', type: 'text/plain' })).toBe('unsupported');
  });

  it('explains how to convert office files', () => {
    expect(unsupportedMessage('Week 3.pptx')).toMatch(/PowerPoint file.*Export it as a PDF/);
    expect(unsupportedMessage('Essay.pages')).toMatch(/Pages file/);
    expect(unsupportedMessage('data.zip')).toMatch(/Upload PDFs or images/);
    expect(extensionOf('a.b.JPEG')).toBe('jpeg');
    expect(extensionOf('README')).toBe('');
  });
});

describe('prepareFile', () => {
  const decode800x600 = async () => ({ width: 800, height: 600 });

  it('reads an image’s pixel size and keeps its bytes', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'whiteboard.png', { type: 'image/png' });
    const prepared = await prepareFile(file, decode800x600);
    expect(prepared).toMatchObject({ kind: 'image', fileName: 'whiteboard.png', mimeType: 'image/png', pixelWidth: 800, pixelHeight: 600 });
    expect(prepared.data.byteLength).toBe(3);
  });

  it('fills in a MIME type from the extension when the browser gives none', async () => {
    const prepared = await prepareFile(new File([new Uint8Array(4)], 'IMG_1.JPG'), decode800x600);
    expect(prepared.kind === 'image' && prepared.mimeType).toBe('image/jpeg');
  });

  it('reports unsupported, oversized, undecodable and HEIC files clearly', async () => {
    const reject = async (file: File, decode = decode800x600) => {
      const err = await prepareFile(file, decode).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UploadError);
      return (err as Error).message;
    };
    expect(await reject(new File(['x'], 'report.docx'))).toMatch(/Word file/);
    const big = new File([new Uint8Array(8)], 'huge.jpg', { type: 'image/jpeg' });
    Object.defineProperty(big, 'size', { value: MAX_IMAGE_BYTES + 1 });
    expect(await reject(big)).toMatch(/larger than 50 MB/);
    const broken = () => Promise.reject(new Error('decode failed'));
    expect(await reject(new File(['x'], 'pic.png', { type: 'image/png' }), broken)).toMatch(/looks damaged/);
    expect(await reject(new File(['x'], 'IMG.HEIC'), broken)).toMatch(/can’t open HEIC/);
    expect(await reject(new File(['hello'], 'fake.pdf', { type: 'application/pdf' }))).toBe('“fake.pdf” isn’t a PDF.');
  });
});

describe('image pages', () => {
  it('sizes pages so the longer side matches A4, keeping the aspect ratio', () => {
    expect(imagePageSize(4032, 3024)).toEqual({ width: IMAGE_PAGE_LONG_SIDE, height: 631.5 });
    expect(imagePageSize(300, 600)).toEqual({ width: 421, height: IMAGE_PAGE_LONG_SIDE });
    expect(imagePageSize(0, 0)).toEqual({ width: IMAGE_PAGE_LONG_SIDE, height: IMAGE_PAGE_LONG_SIDE });
  });

  it('titles documents after the file, without its extension', () => {
    expect(titleFromFileName('Lecture 3.final.PDF')).toBe('Lecture 3.final');
    expect(titleFromFileName('IMG_0042.HEIC')).toBe('IMG_0042');
  });

  it('decodes big photos at a capped size', () => {
    expect(fitWithin(8000, 6000)).toEqual({ width: MAX_IMAGE_SIDE, height: 3072 });
    expect(fitWithin(1200, 900)).toEqual({ width: 1200, height: 900 });
  });

  it('combines background providers for documents mixing PDFs and images', () => {
    const page = { id: 'p' } as Page;
    const a = { tag: 'a' } as unknown as CanvasImageSource;
    const both = combineProviders(undefined, () => null, () => a);
    expect(both(page, 1)).toBe(a);
    expect(combineProviders()(page, 1)).toBeNull();
  });
});

/**
 * Core domain models for NoteForge.
 *
 * Coordinates: every page has its own coordinate space measured in PDF points
 * (1/72 inch), origin top-left, y pointing down. Strokes are stored in page
 * space, so they stay locked to the page regardless of zoom, scroll or the
 * device's pixel ratio. The view layer converts page space <-> screen space.
 *
 * Time: timestamps on records are epoch milliseconds. Stroke points carry `t`,
 * milliseconds since the stroke began. When a stroke is written during an audio
 * recording, `stroke.audio.offsetMs` is the position in that clip where the
 * stroke began, so a point's position in the clip is `audio.offsetMs + point.t`.
 */

export type Id = string;
export type EpochMs = number;

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

export interface Folder {
  id: Id;
  name: string;
  /** null = top level of the library. */
  parentId: Id | null;
  color: string;
  createdAt: EpochMs;
  updatedAt: EpochMs;
}

/**
 * A notebook is a hand-made document. `pdf` and `image` documents were created
 * by uploading a file; their pages show the file and take ink on top.
 */
export type DocumentKind = 'notebook' | 'pdf' | 'image';

/** Documents made from uploaded files (shown in the Library's Files section). */
export function isFileDocument(kind: DocumentKind): boolean {
  return kind !== 'notebook';
}

/** Paged = discrete sheets with gaps; continuous = one long vertical scroll. */
export type LayoutMode = 'paged' | 'continuous';

export type PaperSize = 'a4' | 'letter';
export type Orientation = 'portrait' | 'landscape';
export type PageTemplate = 'blank' | 'lined' | 'grid' | 'dot-grid';

export interface PaperSpec {
  size: PaperSize;
  orientation: Orientation;
}

export interface NoteDocument {
  id: Id;
  title: string;
  kind: DocumentKind;
  /** null = top level of the library. */
  folderId: Id | null;
  layout: LayoutMode;
  paper: PaperSpec;
  /** Template applied to newly added pages. */
  defaultTemplate: PageTemplate;
  /** Ordered page ids; the single source of truth for page order. */
  pageIds: Id[];
  /**
   * Named sections (dividers) in display order. Absent or empty means the
   * notebook isn't divided; once it has sections, every page belongs to one.
   */
  sections?: Section[];
  tags: string[];
  coverColor: string;
  createdAt: EpochMs;
  updatedAt: EpochMs;
  lastOpenedAt: EpochMs | null;
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

export type PageBackground =
  | { kind: 'template'; template: PageTemplate }
  | { kind: 'pdf'; pdfId: Id; pdfPageIndex: number }
  | { kind: 'image'; imageId: Id };

/** A divider inside a notebook, holding some of its pages. */
export interface Section {
  id: Id;
  name: string;
  color: string;
}

export interface Page {
  id: Id;
  documentId: Id;
  /** Page size in PDF points. */
  width: number;
  height: number;
  background: PageBackground;
  /** The section this page belongs to, when its notebook has sections. */
  sectionId?: Id | null;
  createdAt: EpochMs;
  updatedAt: EpochMs;
}

// ---------------------------------------------------------------------------
// Ink
// ---------------------------------------------------------------------------

export type InkTool = 'pen' | 'monoline' | 'highlighter';

export interface StrokePoint {
  /** Page-space coordinates in PDF points. */
  x: number;
  y: number;
  /** 0..1. Mouse and touch input without pressure report 0.5. */
  pressure: number;
  /** Milliseconds since the stroke started. */
  t: number;
}

export interface StrokeAudioLink {
  clipId: Id;
  /** Position in the clip, in ms, at which the stroke started. */
  offsetMs: number;
}

export interface Stroke {
  id: Id;
  pageId: Id;
  documentId: Id;
  tool: InkTool;
  /** CSS hex colour, e.g. "#1f2430". */
  color: string;
  /** Base width in PDF points before pressure is applied. */
  width: number;
  points: StrokePoint[];
  /** Present when the stroke was written while an audio clip was recording. */
  audio: StrokeAudioLink | null;
  createdAt: EpochMs;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

export interface AudioClip {
  id: Id;
  documentId: Id;
  /** Page that was open when recording began, if any. */
  pageId: Id | null;
  title: string;
  /** MIME type actually produced by MediaRecorder, e.g. "audio/mp4". */
  mimeType: string;
  durationMs: number;
  sizeBytes: number;
  createdAt: EpochMs;
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

export interface PdfAsset {
  id: Id;
  documentId: Id;
  fileName: string;
  sizeBytes: number;
  pageCount: number;
  createdAt: EpochMs;
}

/** An uploaded image (photo, scan, screenshot); bytes live in `imageData`. */
export interface ImageAsset {
  id: Id;
  documentId: Id;
  fileName: string;
  mimeType: string;
  /** Pixel size of the original. */
  pixelWidth: number;
  pixelHeight: number;
  sizeBytes: number;
  createdAt: EpochMs;
}

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------

export interface ToolPreset {
  tool: InkTool;
  color: string;
  width: number;
}

export interface AppSettings {
  /** When true only `pointerType === "pen"` draws; fingers pan and zoom. */
  penOnly: boolean;
  /**
   * Whether the user has picked pen-only/finger drawing themselves. Until they
   * do, fingers draw, and the first Apple Pencil touch switches to pen-only.
   */
  penOnlyChosen: boolean;
  sidebarCollapsed: boolean;
  libraryView: 'grid' | 'list';
  colorPresets: string[];
  toolPresets: Record<InkTool, ToolPreset>;
  /** When the library was last saved to a backup file (epoch ms), or null if never. */
  lastBackupAt: EpochMs | null;
}

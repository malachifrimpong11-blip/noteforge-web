import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { LibrarySection } from '../../app/router';
import { useSettings, useStorage } from '../../app/StorageContext';
import { useToast } from '../../app/toasts';
import { useMediaQuery } from '../../app/useMediaQuery';
import type { Folder, Id, NoteDocument } from '../../models/types';
import type { CreateNotebookInput } from '../../storage';
import { ActionMenu, type MenuAction } from '../../ui/ActionMenu';
import { ConfirmDialog, PromptDialog } from '../../ui/dialogs';
import { Icon } from '../../ui/Icon';
import { prepareFile, UPLOAD_ACCEPT } from '../files/prepareFile';
import { SaveFileDialog, type SaveJob } from '../../ui/SaveFileDialog';
import { ItemCollection } from './ItemCollection';
import { MoveDialog } from './MoveDialog';
import { NewNotebookDialog } from './NewNotebookDialog';
import {
  descendantIds,
  folderItemCounts,
  folderPath,
  sectionTitle,
  selectSection,
  tagCounts,
} from './selectors';
import { Sidebar } from './Sidebar';
import { TagsDialog } from './TagsDialog';
import './library.css';

type DialogState =
  | { kind: 'new-notebook' }
  | { kind: 'new-folder'; parentId: Id | null }
  | { kind: 'rename-document'; doc: NoteDocument }
  | { kind: 'rename-folder'; folder: Folder }
  | { kind: 'move-document'; doc: NoteDocument }
  | { kind: 'move-folder'; folder: Folder }
  | { kind: 'tags'; doc: NoteDocument }
  | { kind: 'delete-document'; doc: NoteDocument }
  | { kind: 'delete-folder'; folder: Folder };

type MenuState =
  | { kind: 'document'; doc: NoteDocument; anchor: HTMLElement }
  | { kind: 'folder'; folder: Folder; anchor: HTMLElement };

interface LibraryViewProps {
  section: LibrarySection;
  onNavigate: (section: LibrarySection) => void;
  onOpenDocument: (id: Id) => void;
}

export function LibraryView({ section, onNavigate, onOpenDocument }: LibraryViewProps) {
  const storage = useStorage();
  const { run, show } = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [settings, updateSettings] = useSettings();
  const folders = useLiveQuery(() => storage.folders.listAll(), [storage]);
  const documents = useLiveQuery(() => storage.documents.listAll(), [storage]);

  const narrow = useMediaQuery('(max-width: 899px)');
  const [overlayOpen, setOverlayOpen] = useState(false);
  const sidebarVisible = narrow ? overlayOpen : !(settings?.sidebarCollapsed ?? false);
  const view = settings?.libraryView ?? 'grid';

  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const now = useNow(60_000);

  const allFolders = folders ?? [];
  const allDocuments = documents ?? [];
  const contents = useMemo(
    () => selectSection(allFolders, allDocuments, section, query),
    [allFolders, allDocuments, section, query],
  );
  const counts = useMemo(() => folderItemCounts(allFolders, allDocuments), [allFolders, allDocuments]);
  const knownTags = useMemo(() => tagCounts(allDocuments).map((t) => t.tag), [allDocuments]);
  const currentFolderId = section.kind === 'folder' ? section.folderId : null;
  const loading = folders === undefined || documents === undefined;
  const missingFolder =
    !loading && currentFolderId !== null && !allFolders.some((f) => f.id === currentFolderId);

  const navigate = (s: LibrarySection) => {
    setQuery('');
    if (narrow) setOverlayOpen(false);
    onNavigate(s);
  };

  const toggleSidebar = () => {
    if (narrow) setOverlayOpen((o) => !o);
    else void updateSettings({ sidebarCollapsed: !(settings?.sidebarCollapsed ?? false) });
  };

  const close = () => setDialog(null);

  // ---- actions --------------------------------------------------------------

  const createNotebook = async (input: CreateNotebookInput) => {
    let id: Id | null = null;
    const ok = await run(async () => {
      id = (await storage.documents.createNotebook({ ...input, folderId: currentFolderId })).id;
    });
    close();
    if (ok && id) onOpenDocument(id);
  };

  /**
   * Uploads files (PDFs and images) as new documents in the current folder.
   * Each file is checked on its own, so one bad file doesn't stop the rest.
   * A single upload opens straight away, ready to write on.
   */
  const uploadFiles = async (files: File[]) => {
    if (!files.length) return;
    setUploading(true);
    show(files.length === 1 ? `Uploading “${files[0]!.name}”…` : `Uploading ${files.length} files…`);
    const created: Id[] = [];
    for (const file of files) {
      try {
        const prepared = await prepareFile(file);
        const doc = await storage.files.createDocument(prepared, {
          folderId: currentFolderId,
          tags: section.kind === 'tag' ? [section.tag] : [],
        });
        created.push(doc.id);
      } catch (e) {
        show(e instanceof Error ? e.message : String(e), 'error');
      }
    }
    setUploading(false);
    if (files.length === 1 && created[0]) onOpenDocument(created[0]);
    else if (created.length) show(`Uploaded ${created.length} of ${files.length} files`);
  };

  // Drag and drop from the Files app (iPadOS) or Finder.
  const [dropping, setDropping] = useState(false);
  const dragDepth = useRef(0);
  const hasFiles = (e: DragEvent) => [...e.dataTransfer.types].includes('Files');
  const dropHandlers = {
    onDragEnter: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current++;
      setDropping(true);
    },
    onDragOver: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave: () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDropping(false);
    },
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current = 0;
      setDropping(false);
      void uploadFiles([...e.dataTransfer.files]);
    },
  };

  const [saveJob, setSaveJob] = useState<SaveJob | null>(null);
  const downloadOriginal = (doc: NoteDocument) =>
    setSaveJob({
      title: 'Original file',
      prepare: async () => {
        const [file] = await storage.files.listForDocument(doc.id);
        if (!file) throw new Error('No original file is stored for this document.');
        const original = await storage.files.getOriginal(file.kind, file.id);
        return new File([original.blob], original.fileName, { type: original.blob.type });
      },
    });

  const documentActions = (doc: NoteDocument): MenuAction[] => [
    { label: 'Open', icon: 'open', onSelect: () => onOpenDocument(doc.id) },
    { label: 'Rename', icon: 'edit', onSelect: () => setDialog({ kind: 'rename-document', doc }) },
    { label: 'Tags', icon: 'tag', onSelect: () => setDialog({ kind: 'tags', doc }) },
    { label: 'Move', icon: 'move', onSelect: () => setDialog({ kind: 'move-document', doc }) },
    ...(doc.kind !== 'notebook'
      ? [{ label: 'Save original file', icon: 'import' as const, onSelect: () => downloadOriginal(doc) }]
      : []),
    {
      label: 'Duplicate',
      icon: 'copy',
      onSelect: () => void run(() => storage.documents.duplicate(doc.id), `Duplicated “${doc.title}”`),
    },
    { label: 'Delete', icon: 'trash', danger: true, onSelect: () => setDialog({ kind: 'delete-document', doc }) },
  ];

  const folderActions = (folder: Folder): MenuAction[] => [
    { label: 'Open', icon: 'open', onSelect: () => navigate({ kind: 'folder', folderId: folder.id }) },
    { label: 'Rename', icon: 'edit', onSelect: () => setDialog({ kind: 'rename-folder', folder }) },
    { label: 'Move', icon: 'move', onSelect: () => setDialog({ kind: 'move-folder', folder }) },
    { label: 'Delete', icon: 'trash', danger: true, onSelect: () => setDialog({ kind: 'delete-folder', folder }) },
  ];

  const deleteFolder = async (folder: Folder) => {
    close();
    const doomed = descendantIds(allFolders, folder.id);
    const ok = await run(() => storage.folders.delete(folder.id), `Deleted “${folder.name}”`);
    if (ok && currentFolderId !== null && doomed.has(currentFolderId)) {
      navigate({ kind: 'folder', folderId: folder.parentId });
    }
  };

  // ---- render ---------------------------------------------------------------

  const breadcrumbs = section.kind === 'folder' ? folderPath(allFolders, section.folderId) : [];
  const title = query.trim() ? 'Search' : sectionTitle(section, allFolders);
  const isEmpty = contents.folders.length === 0 && contents.documents.length === 0;

  return (
    <div className={sidebarVisible ? 'library library--sidebar' : 'library'}>
      {sidebarVisible && (
        <>
          {narrow && <div className="scrim" onPointerDown={() => setOverlayOpen(false)} />}
          <Sidebar
            section={section}
            folders={allFolders}
            documents={allDocuments}
            onNavigate={navigate}
            onNewFolder={() => setDialog({ kind: 'new-folder', parentId: null })}
          />
        </>
      )}

      <main className="library__main" {...dropHandlers}>
        {dropping && (
          <div className="drop-overlay" aria-hidden="true">
            <Icon name="upload" size={40} />
            <span>Drop PDFs or images to upload</span>
          </div>
        )}
        <header className="toolbar">
          <button
            type="button"
            className="icon-btn"
            aria-label={sidebarVisible ? 'Hide sidebar' : 'Show sidebar'}
            aria-expanded={sidebarVisible}
            onClick={toggleSidebar}
          >
            <Icon name="sidebar" />
          </button>
          <div className="toolbar__title">
            {breadcrumbs.length > 0 && !query.trim() && (
              <nav className="crumbs" aria-label="Breadcrumb">
                <button type="button" className="crumb" onClick={() => navigate({ kind: 'folder', folderId: null })}>
                  Library
                </button>
                {breadcrumbs.slice(0, -1).map((f) => (
                  <span key={f.id} className="crumbs__part">
                    <Icon name="chevron" size={14} />
                    <button type="button" className="crumb" onClick={() => navigate({ kind: 'folder', folderId: f.id })}>
                      {f.name}
                    </button>
                  </span>
                ))}
              </nav>
            )}
            <h1>{title}</h1>
          </div>
          <label className="search">
            <Icon name="search" size={18} />
            <input
              type="search"
              placeholder="Search"
              aria-label="Search notes"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="icon-btn"
            aria-label={view === 'grid' ? 'Show as list' : 'Show as grid'}
            onClick={() => void updateSettings({ libraryView: view === 'grid' ? 'list' : 'grid' })}
          >
            <Icon name={view === 'grid' ? 'list' : 'grid'} />
          </button>
          {section.kind === 'folder' && (
            <button
              type="button"
              className="icon-btn"
              aria-label="New folder here"
              onClick={() => setDialog({ kind: 'new-folder', parentId: currentFolderId })}
            >
              <Icon name="folder" />
            </button>
          )}
          <button
            type="button"
            className="btn btn--ghost btn--icon"
            disabled={uploading}
            title="Upload PDFs or images to write on"
            onClick={() => fileInput.current?.click()}
          >
            <Icon name="upload" size={20} />
            <span className="btn__label">Upload</span>
          </button>
          <input
            ref={fileInput}
            type="file"
            accept={UPLOAD_ACCEPT}
            multiple
            hidden
            aria-label="Files to upload"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = ''; // allow picking the same file again
              void uploadFiles(files);
            }}
          />
          <button type="button" className="btn btn--icon" onClick={() => setDialog({ kind: 'new-notebook' })}>
            <Icon name="plus" size={20} />
            <span className="btn__label">New notebook</span>
          </button>
        </header>

        <div className="library__content">
          {loading ? null : missingFolder ? (
            <EmptyState
              title="Folder not found"
              message="It may have been deleted."
              action={{ label: 'Back to Library', onClick: () => navigate({ kind: 'folder', folderId: null }) }}
            />
          ) : isEmpty ? (
            <EmptyState
              {...emptyCopy(section, query)}
              action={emptyAction(section, query, () => setDialog({ kind: 'new-notebook' }), () => fileInput.current?.click())}
            />
          ) : (
            <ItemCollection
              view={view}
              folders={contents.folders}
              documents={contents.documents}
              folderCounts={counts}
              now={now}
              onOpenFolder={(f) => navigate({ kind: 'folder', folderId: f.id })}
              onOpenDocument={(d) => onOpenDocument(d.id)}
              onFolderMenu={(folder, anchor) => setMenu({ kind: 'folder', folder, anchor })}
              onDocumentMenu={(doc, anchor) => setMenu({ kind: 'document', doc, anchor })}
            />
          )}
        </div>
      </main>

      {saveJob && <SaveFileDialog job={saveJob} onClose={() => setSaveJob(null)} />}
      {menu && (
        <ActionMenu
          anchor={menu.anchor}
          label={menu.kind === 'document' ? `Actions for ${menu.doc.title}` : `Actions for ${menu.folder.name}`}
          actions={menu.kind === 'document' ? documentActions(menu.doc) : folderActions(menu.folder)}
          onClose={() => setMenu(null)}
        />
      )}

      {dialog?.kind === 'new-notebook' && (
        <NewNotebookDialog
          initialTags={section.kind === 'tag' ? [section.tag] : []}
          onCreate={(input) => void createNotebook(input)}
          onClose={close}
        />
      )}
      {dialog?.kind === 'new-folder' && (
        <PromptDialog
          title="New folder"
          label="Name"
          confirmLabel="Create"
          onClose={close}
          onConfirm={(name) => {
            close();
            void run(() => storage.folders.create({ name, parentId: dialog.parentId }));
          }}
        />
      )}
      {dialog?.kind === 'rename-document' && (
        <PromptDialog
          title="Rename notebook"
          label="Title"
          initialValue={dialog.doc.title}
          onClose={close}
          onConfirm={(name) => {
            close();
            void run(() => storage.documents.rename(dialog.doc.id, name));
          }}
        />
      )}
      {dialog?.kind === 'rename-folder' && (
        <PromptDialog
          title="Rename folder"
          label="Name"
          initialValue={dialog.folder.name}
          onClose={close}
          onConfirm={(name) => {
            close();
            void run(() => storage.folders.rename(dialog.folder.id, name));
          }}
        />
      )}
      {dialog?.kind === 'move-document' && (
        <MoveDialog
          itemName={dialog.doc.title}
          folders={allFolders}
          currentFolderId={dialog.doc.folderId}
          onClose={close}
          onMove={(folderId) => {
            close();
            void run(() => storage.documents.move(dialog.doc.id, folderId), `Moved “${dialog.doc.title}”`);
          }}
        />
      )}
      {dialog?.kind === 'move-folder' && (
        <MoveDialog
          itemName={dialog.folder.name}
          folders={allFolders}
          currentFolderId={dialog.folder.parentId}
          movingFolderId={dialog.folder.id}
          onClose={close}
          onMove={(parentId) => {
            close();
            void run(() => storage.folders.move(dialog.folder.id, parentId), `Moved “${dialog.folder.name}”`);
          }}
        />
      )}
      {dialog?.kind === 'tags' && (
        <TagsDialog
          title={dialog.doc.title}
          tags={dialog.doc.tags}
          knownTags={knownTags}
          onClose={close}
          onSave={(tags) => {
            close();
            void run(() => storage.documents.setTags(dialog.doc.id, tags));
          }}
        />
      )}
      {dialog?.kind === 'delete-document' && (
        <ConfirmDialog
          title="Delete notebook?"
          message={`“${dialog.doc.title}” and all of its pages, ink, recordings and PDFs will be permanently deleted.`}
          confirmLabel="Delete"
          danger
          onClose={close}
          onConfirm={() => {
            close();
            void run(() => storage.documents.delete(dialog.doc.id), `Deleted “${dialog.doc.title}”`);
          }}
        />
      )}
      {dialog?.kind === 'delete-folder' && (
        <ConfirmDialog
          title="Delete folder?"
          message={`“${dialog.folder.name}”, its subfolders and every notebook inside them will be permanently deleted.`}
          confirmLabel="Delete folder"
          danger
          onClose={close}
          onConfirm={() => void deleteFolder(dialog.folder)}
        />
      )}
    </div>
  );
}

function emptyCopy(section: LibrarySection, query: string): { title: string; message: string } {
  if (query.trim()) return { title: 'No results', message: `Nothing matches “${query.trim()}”.` };
  switch (section.kind) {
    case 'folder':
      return section.folderId === null
        ? { title: 'Your library is empty', message: 'Create a notebook to start writing.' }
        : { title: 'This folder is empty', message: 'Create a notebook here, or move one in.' };
    case 'recents':
      return { title: 'Nothing opened yet', message: 'Notebooks you open will show up here.' };
    case 'tag':
      return { title: 'No notebooks with this tag', message: 'Add tags from a notebook’s ••• menu.' };
    case 'files':
      return {
        title: 'No files yet',
        message: 'Upload PDFs, slides saved as PDF, scans or photos, then write and highlight right on them. You can also drag files here.',
      };
  }
}

function emptyAction(section: LibrarySection, query: string, onNew: () => void, onUpload: () => void) {
  if (query.trim() || section.kind === 'recents') return undefined;
  if (section.kind === 'files') return { label: 'Upload files', onClick: onUpload };
  return { label: 'New notebook', onClick: onNew };
}

function EmptyState({
  title,
  message,
  action,
}: {
  title: string;
  message: string;
  action?: { label: string; onClick: () => void } | undefined;
}) {
  return (
    <div className="empty">
      <div className="empty__art">
        <Icon name="notebook" size={48} />
      </div>
      <h2>{title}</h2>
      <p className="muted">{message}</p>
      {action && (
        <button type="button" className="btn" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  );
}

/** Current time, refreshed on an interval so relative timestamps stay fresh. */
function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

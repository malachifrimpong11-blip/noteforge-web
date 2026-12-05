import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { useStorage } from '../../app/StorageContext';
import { useToast } from '../../app/toasts';
import { COVER_COLORS } from '../../models/defaults';
import { sectionsOf } from '../../models/sections';
import type { Id, NoteDocument, Page, Section } from '../../models/types';
import { ActionMenu, type MenuAction } from '../../ui/ActionMenu';
import { ConfirmDialog } from '../../ui/dialogs';
import { Icon } from '../../ui/Icon';
import { useLongPress } from '../../ui/useLongPress';
import { SectionDialog } from '../document/SectionTabs';
import '../library/library.css';
import './notebook.css';

interface NotebookHomeProps {
  id: Id;
  onBack: (doc: NoteDocument | null) => void;
  /** Opens the editor, at a section when given. `replace` swaps this screen out of the history. */
  onOpen: (sectionId?: Id, opts?: { replace?: boolean }) => void;
}

/** Whether a document opens on its home screen (sections as folders) rather than straight into the editor. */
export function hasNotebookHome(doc: Pick<NoteDocument, 'kind' | 'sections'>): boolean {
  return doc.kind === 'notebook' || sectionsOf(doc).length > 0;
}

/**
 * A notebook's home: its sections shown as folders you can open, plus "New
 * section". An undivided notebook shows its pages as one folder.
 */
export function NotebookHome({ id, onBack, onOpen }: NotebookHomeProps) {
  const storage = useStorage();
  const { run } = useToast();
  const doc = useLiveQuery(async () => (await storage.db.documents.get(id)) ?? null, [storage, id]);
  const pages = useLiveQuery(() => storage.pages.listForDocument(id).catch(() => [] as Page[]), [storage, id]);
  const [dialog, setDialog] = useState<{ section?: Section } | null>(null);
  const [deleting, setDeleting] = useState<Section | null>(null);
  const [menu, setMenu] = useState<{ section: Section; index: number; anchor: HTMLElement } | null>(null);

  // Uploaded PDFs and images without sections have no home screen: go straight to the pages.
  useEffect(() => {
    if (doc && !hasNotebookHome(doc)) onOpen(undefined, { replace: true });
  }, [doc, onOpen]);

  const counts = useMemo(() => {
    const m = new Map<Id, number>();
    for (const p of pages ?? []) if (p.sectionId) m.set(p.sectionId, (m.get(p.sectionId) ?? 0) + 1);
    return m;
  }, [pages]);

  if (doc === undefined) return null;
  if (doc === null) {
    return (
      <div className="notebook-home">
        <header className="toolbar">
          <button type="button" className="icon-btn" aria-label="Back to library" onClick={() => onBack(null)}>
            <Icon name="back" />
          </button>
          <div className="toolbar__title">
            <h1>Not found</h1>
          </div>
        </header>
        <p className="notebook-home__intro">This notebook no longer exists.</p>
      </div>
    );
  }

  if (!hasNotebookHome(doc)) return null;
  const sections = sectionsOf(doc);
  const pageCount = doc.pageIds.length;

  const save = (name: string, color: string) => {
    const editing = dialog?.section;
    setDialog(null);
    if (editing) {
      void run(async () => {
        if (name !== editing.name) await storage.sections.rename(doc.id, editing.id, name);
        if (color !== editing.color) await storage.sections.setColor(doc.id, editing.id, color);
      });
    } else {
      void run(() => storage.sections.add(doc.id, { name, color }), `Section “${name}” added`);
    }
  };

  const actions = (section: Section, index: number): MenuAction[] => {
    const list: MenuAction[] = [
      { label: 'Open', icon: 'open', onSelect: () => onOpen(section.id) },
      { label: 'Rename or recolour…', icon: 'edit', onSelect: () => setDialog({ section }) },
    ];
    if (index > 0) list.push({ label: 'Move earlier', icon: 'back', onSelect: () => void run(() => storage.sections.move(doc.id, section.id, index - 1)) });
    if (index < sections.length - 1) {
      list.push({ label: 'Move later', icon: 'chevron', onSelect: () => void run(() => storage.sections.move(doc.id, section.id, index + 1)) });
    }
    if (sections.length > 1) list.push({ label: 'Delete section', icon: 'trash', danger: true, onSelect: () => setDeleting(section) });
    return list;
  };

  return (
    <div className="notebook-home">
      <header className="toolbar">
        <button type="button" className="icon-btn" aria-label="Back to library" onClick={() => onBack(doc)}>
          <Icon name="back" />
        </button>
        <div className="toolbar__title">
          <h1>{doc.title}</h1>
        </div>
        <button type="button" className="btn btn--ghost btn--icon" onClick={() => setDialog({})}>
          <Icon name="plus" size={20} />
          <span className="btn__label">New section</span>
        </button>
      </header>
      <main className="library__content">
        <p className="notebook-home__intro">
          {sections.length
            ? 'Open a section to write in it. Press and hold a section to rename, recolour, reorder or delete it.'
            : 'Split this notebook into sections, like sub-folders: for example Lectures, Homework, Week 1.'}
        </p>
        <ul className="items items--grid" aria-label="Sections">
          {sections.length === 0 && (
            <Tile
              label="All pages"
              meta={`${pageCount} ${pageCount === 1 ? 'page' : 'pages'}`}
              color={doc.coverColor}
              icon="notebook"
              onOpen={() => onOpen()}
            />
          )}
          {sections.map((s, i) => {
            const n = counts.get(s.id) ?? 0;
            return (
              <Tile
                key={s.id}
                label={s.name}
                meta={`${n} ${n === 1 ? 'page' : 'pages'}`}
                color={s.color}
                icon="folder"
                onOpen={() => onOpen(s.id)}
                onMenu={(anchor) => setMenu({ section: s, index: i, anchor })}
              />
            );
          })}
          <li className="item item--grid">
            <button type="button" className="item__open" onClick={() => setDialog({})}>
              <span className="item__art notebook-home__new" aria-hidden="true">
                <Icon name="plus" size={40} />
              </span>
              <span className="item__text">
                <span className="item__title">New section</span>
                <span className="item__meta">Add a sub-folder</span>
              </span>
            </button>
          </li>
        </ul>
      </main>
      {menu && (
        <ActionMenu
          anchor={menu.anchor}
          label={`Actions for section ${menu.section.name}`}
          actions={actions(menu.section, menu.index)}
          onClose={() => setMenu(null)}
        />
      )}
      {dialog && (
        <SectionDialog
          {...(dialog.section ? { section: dialog.section } : {})}
          defaultColor={COVER_COLORS[(sections.length + (sections.length ? 0 : 1)) % COVER_COLORS.length]}
          {...(sections.length === 0 && pageCount > 0
            ? { note: 'The pages already in this notebook go into a section called “General”, which you can rename.' }
            : {})}
          onSave={save}
          onClose={() => setDialog(null)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete section?"
          message={(() => {
            const n = counts.get(deleting.id) ?? 0;
            return `“${deleting.name}” and its ${n} ${n === 1 ? 'page' : 'pages'} (with their ink) will be permanently deleted.`;
          })()}
          confirmLabel="Delete section"
          danger
          onClose={() => setDeleting(null)}
          onConfirm={() => {
            const section = deleting;
            setDeleting(null);
            void run(() => storage.sections.delete(doc.id, section.id), 'Section deleted');
          }}
        />
      )}
    </div>
  );
}

function Tile({
  label,
  meta,
  color,
  icon,
  onOpen,
  onMenu,
}: {
  label: string;
  meta: string;
  color: string;
  icon: 'folder' | 'notebook';
  onOpen: () => void;
  onMenu?: (anchor: HTMLElement) => void;
}) {
  const press = useLongPress<HTMLButtonElement>((el) => onMenu?.(el));
  return (
    <li className="item item--grid">
      <button type="button" className="item__open" onClick={onOpen} {...(onMenu ? press : {})}>
        <span className="item__art item__art--folder" style={{ color }}>
          <Icon name={icon} size={64} />
        </span>
        <span className="item__text">
          <span className="item__title">{label}</span>
          <span className="item__meta">{meta}</span>
        </span>
      </button>
      {onMenu && (
        <button
          type="button"
          className="icon-btn item__more"
          aria-label={`More actions for ${label}`}
          onClick={(e) => onMenu(e.currentTarget)}
        >
          <Icon name="more" />
        </button>
      )}
    </li>
  );
}

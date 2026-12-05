import type { Folder, Id, NoteDocument } from '../../models/types';
import { Icon } from '../../ui/Icon';
import { useLongPress } from '../../ui/useLongPress';
import { formatRelativeTime } from './selectors';

interface ItemCollectionProps {
  view: 'grid' | 'list';
  folders: Folder[];
  documents: NoteDocument[];
  folderCounts: Map<Id, number>;
  now: number;
  onOpenFolder: (folder: Folder) => void;
  onOpenDocument: (doc: NoteDocument) => void;
  onFolderMenu: (folder: Folder, anchor: HTMLElement) => void;
  onDocumentMenu: (doc: NoteDocument, anchor: HTMLElement) => void;
}

export function ItemCollection(props: ItemCollectionProps) {
  const { view, folders, documents } = props;
  return (
    <ul className={view === 'grid' ? 'items items--grid' : 'items items--list'} aria-label="Library items">
      {folders.map((f) => (
        <FolderItem key={f.id} folder={f} {...props} />
      ))}
      {documents.map((d) => (
        <DocumentItem key={d.id} doc={d} {...props} />
      ))}
    </ul>
  );
}

function FolderItem({
  folder,
  view,
  folderCounts,
  onOpenFolder,
  onFolderMenu,
}: ItemCollectionProps & { folder: Folder }) {
  const count = folderCounts.get(folder.id) ?? 0;
  const press = useLongPress<HTMLButtonElement>((el) => onFolderMenu(folder, el));
  return (
    <li className={`item item--${view}`}>
      <button type="button" className="item__open" onClick={() => onOpenFolder(folder)} {...press}>
        <span className="item__art item__art--folder" style={{ color: folder.color }}>
          <Icon name="folder" size={view === 'grid' ? 64 : 28} />
        </span>
        <span className="item__text">
          <span className="item__title">{folder.name}</span>
          <span className="item__meta">
            {count} {count === 1 ? 'item' : 'items'}
          </span>
        </span>
      </button>
      <button
        type="button"
        className="icon-btn item__more"
        aria-label={`More actions for ${folder.name}`}
        onClick={(e) => onFolderMenu(folder, e.currentTarget)}
      >
        <Icon name="more" />
      </button>
    </li>
  );
}

function DocumentItem({ doc, view, now, onOpenDocument, onDocumentMenu }: ItemCollectionProps & { doc: NoteDocument }) {
  const pages = doc.pageIds.length;
  const sections = doc.sections?.length ?? 0;
  const landscape = doc.paper.orientation === 'landscape';
  const press = useLongPress<HTMLButtonElement>((el) => onDocumentMenu(doc, el));
  return (
    <li className={`item item--${view}`}>
      <button type="button" className="item__open" onClick={() => onOpenDocument(doc)} {...press}>
        {/* Fixed-ratio frame so portrait and landscape covers share a baseline in the grid. */}
        <span className="item__frame" aria-hidden="true">
          <span
            className={landscape ? 'cover cover--landscape' : 'cover'}
            style={{ ['--cover' as string]: doc.coverColor }}
          >
            <span className="cover__spine" />
            {doc.kind !== 'notebook' && (
              <span className={`cover__badge cover__badge--${doc.kind}`} title={doc.kind === 'pdf' ? 'PDF' : 'Image'}>
                <Icon name={doc.kind === 'pdf' ? 'pdf' : 'image'} size={16} />
              </span>
            )}
          </span>
        </span>
        <span className="item__text">
          <span className="item__title">{doc.title}</span>
          <span className="item__meta">
            {formatRelativeTime(doc.updatedAt, now)} · {pages} {pages === 1 ? 'page' : 'pages'}
            {sections > 0 && ` · ${sections} ${sections === 1 ? 'section' : 'sections'}`}
          </span>
          {doc.tags.length > 0 && (
            <span className="item__tags">
              {doc.tags.map((t) => (
                <span key={t} className="chip chip--small">
                  {t}
                </span>
              ))}
            </span>
          )}
        </span>
      </button>
      <button
        type="button"
        className="icon-btn item__more"
        aria-label={`More actions for ${doc.title}`}
        onClick={(e) => onDocumentMenu(doc, e.currentTarget)}
      >
        <Icon name="more" />
      </button>
    </li>
  );
}

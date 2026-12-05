import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect } from 'react';
import { useStorage } from '../../app/StorageContext';
import type { Id, NoteDocument } from '../../models/types';
import { Icon } from '../../ui/Icon';
import './document.css';

interface DocumentScreenProps {
  id: Id;
  onBack: (doc: NoteDocument | null) => void;
}

/** Document shell. Step 3 replaces the body with the canvas engine. */
export function DocumentScreen({ id, onBack }: DocumentScreenProps) {
  const storage = useStorage();
  // `null` = loaded but missing; `undefined` = still loading.
  const doc = useLiveQuery(async () => (await storage.db.documents.get(id)) ?? null, [storage, id]);

  useEffect(() => {
    void storage.documents.markOpened(id).catch(() => undefined);
  }, [storage, id]);

  if (doc === undefined) return null;

  return (
    <div className="doc-screen">
      <header className="toolbar doc-screen__bar">
        <button type="button" className="icon-btn" aria-label="Back to library" onClick={() => onBack(doc)}>
          <Icon name="back" />
        </button>
        <div className="toolbar__title">
          <h1>{doc ? doc.title : 'Not found'}</h1>
        </div>
      </header>
      <div className="doc-screen__body">
        {doc ? (
          <div className="doc-screen__placeholder">
            <p>
              {doc.pageIds.length} {doc.pageIds.length === 1 ? 'page' : 'pages'} · {doc.layout} ·{' '}
              {doc.paper.size.toUpperCase()} {doc.paper.orientation}
            </p>
            <p className="muted">The handwriting canvas arrives in Step 3.</p>
          </div>
        ) : (
          <div className="doc-screen__placeholder">
            <p>This notebook no longer exists.</p>
            <button type="button" className="btn" onClick={() => onBack(null)}>
              Back to library
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

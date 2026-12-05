import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { requestPersistentStorage } from '../storage';
import { storage } from './storage';

/**
 * Step 1 shell: proves the storage layer works in the browser.
 * The real Library view replaces this in Step 2.
 */
export function App() {
  const docs = useLiveQuery(() => storage.documents.listAll(), []);
  const [persistent, setPersistent] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void requestPersistentStorage().then(setPersistent);
  }, []);

  async function createSample() {
    try {
      setError(null);
      await storage.documents.createNotebook({ title: `Notebook ${(docs?.length ?? 0) + 1}` });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <main className="shell">
      <h1>NoteForge Web</h1>
      <p className="muted">
        Storage ready. {docs === undefined ? 'Loading…' : `${docs.length} notebook(s) saved.`}{' '}
        {persistent === null ? '' : persistent ? 'Persistent storage granted.' : 'Storage may be evicted.'}
      </p>
      <button type="button" className="btn" onClick={() => void createSample()}>
        New notebook
      </button>
      {error && <p className="error">{error}</p>}
      <ul className="doc-list">
        {docs?.map((d) => (
          <li key={d.id}>
            <span className="swatch" style={{ background: d.coverColor }} />
            {d.title} · {d.pageIds.length} page(s)
          </li>
        ))}
      </ul>
    </main>
  );
}

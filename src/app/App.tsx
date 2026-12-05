import { useEffect } from 'react';
import { DocumentScreen } from '../features/document/DocumentScreen';
import { LibraryView } from '../features/library/LibraryView';
import { requestPersistentStorage, type Storage } from '../storage';
import { useServiceWorkerUpdate } from './pwa';
import { useRoute } from './router';
import { StorageProvider, useStorage } from './StorageContext';
import { ToastProvider, useToast } from './toasts';

export function App({ storage }: { storage: Storage }) {
  useEffect(() => {
    void requestPersistentStorage();
  }, []);

  return (
    <StorageProvider storage={storage}>
      <ToastProvider>
        <Screens />
        <UpdateBanner />
        <RecoverRecordings />
      </ToastProvider>
    </StorageProvider>
  );
}

function Screens() {
  const [route, navigate] = useRoute();

  if (route.name === 'document') {
    return (
      <DocumentScreen
        key={route.id}
        id={route.id}
        onBack={(doc) =>
          navigate({ name: 'library', section: { kind: 'folder', folderId: doc?.folderId ?? null } })
        }
      />
    );
  }

  return (
    <LibraryView
      section={route.section}
      onNavigate={(section) => navigate({ name: 'library', section })}
      onOpenDocument={(id) => navigate({ name: 'document', id })}
    />
  );
}

/** Rebuilds recordings interrupted by a crash or a closed tab, once per launch. */
function RecoverRecordings() {
  const storage = useStorage();
  const { show } = useToast();
  useEffect(() => {
    void storage.audio
      .recoverOrphans()
      .then((clips) => {
        if (clips.length === 1) show('Recovered a recording that was interrupted.');
        else if (clips.length > 1) show(`Recovered ${clips.length} recordings that were interrupted.`);
      })
      .catch((e: unknown) => console.error('Recording recovery failed', e));
  }, [storage, show]);
  return null;
}

function UpdateBanner() {
  const { updateReady, applyUpdate } = useServiceWorkerUpdate();
  if (!updateReady) return null;
  return (
    <div className="update-banner" role="status">
      <span>A new version of NoteForge is ready.</span>
      <button type="button" className="btn" onClick={applyUpdate}>
        Reload
      </button>
    </div>
  );
}

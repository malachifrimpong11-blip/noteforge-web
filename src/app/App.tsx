import { useEffect } from 'react';
import { DocumentScreen } from '../features/document/DocumentScreen';
import { LibraryView } from '../features/library/LibraryView';
import { requestPersistentStorage, type Storage } from '../storage';
import { useRoute } from './router';
import { StorageProvider } from './StorageContext';
import { ToastProvider } from './toasts';

export function App({ storage }: { storage: Storage }) {
  useEffect(() => {
    void requestPersistentStorage();
  }, []);

  return (
    <StorageProvider storage={storage}>
      <ToastProvider>
        <Screens />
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

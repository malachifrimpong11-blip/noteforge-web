import { useEffect, useState } from 'react';
import { formatBytes } from '../app/storageEstimate';
import { useToast } from '../app/toasts';
import { downloadBlob } from '../features/pdf/download';
import { Modal } from './Modal';

export interface SaveJob {
  /** Dialog title, e.g. "Export as PDF". */
  title: string;
  /** Builds the file. Runs once when the dialog opens. */
  prepare: () => Promise<File>;
}

/** Whether this browser can hand the file to the system share sheet (iPad: "Save to Files"). */
export function canShareFile(file: File): boolean {
  return typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
}

/**
 * Prepares a file, then saves it with a second tap.
 *
 * On iPad, a web app installed on the Home Screen can't reliably "download":
 * links with `download` are ignored or open a dead-end preview, and the share
 * sheet only opens straight from a tap (not after seconds of preparing). So the
 * file is built first, then "Save to Files…" opens the share sheet, where the
 * user picks Files (iCloud Drive or On My iPad), AirDrop, Mail and so on.
 * Browsers without file sharing get a normal download instead.
 */
export function SaveFileDialog({ job, onClose }: { job: SaveJob; onClose: () => void }) {
  const { show } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    job
      .prepare()
      .then((f) => !cancelled && setFile(f))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : 'Couldn’t prepare the file.'));
    return () => {
      cancelled = true;
    };
  }, [job]);

  const download = (f: File) => {
    downloadBlob(f, f.name);
    show('Downloaded. On iPad it’s in Files › Downloads.');
    onClose();
  };

  const share = async (f: File) => {
    setBusy(true);
    try {
      await navigator.share({ files: [f], title: f.name });
      show('Saved');
      onClose();
    } catch (e) {
      // Closing the share sheet isn't an error; other failures fall back to a download.
      if ((e as { name?: string } | null)?.name !== 'AbortError') download(f);
    } finally {
      setBusy(false);
    }
  };

  const shareable = file ? canShareFile(file) : false;

  return (
    <Modal
      title={job.title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          {file && shareable && (
            <button type="button" className="btn btn--ghost" onClick={() => download(file)}>
              Download instead
            </button>
          )}
          {file && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => (shareable ? void share(file) : download(file))}
              data-autofocus
            >
              {shareable ? 'Save to Files…' : 'Download'}
            </button>
          )}
        </>
      }
    >
      {error ? (
        <p className="modal__message error-text">{error}</p>
      ) : file ? (
        <p className="modal__message">
          <strong>{file.name}</strong> ({formatBytes(file.size)}) is ready.
          {shareable && (
            <>
              {' '}
              Tap <strong>Save to Files…</strong>, then choose <strong>Save to Files</strong> and a folder (iCloud Drive or On My
              iPad). You can also send it with AirDrop, Mail or Messages.
            </>
          )}
        </p>
      ) : (
        <p className="modal__message muted">Preparing…</p>
      )}
    </Modal>
  );
}

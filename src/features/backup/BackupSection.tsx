import { useEffect, useRef, useState } from 'react';
import { formatBytes } from '../../app/storageEstimate';
import { useSettings, useStorage } from '../../app/StorageContext';
import { useToast } from '../../app/toasts';
import { BACKUP_PART_BYTES, type BackupPlan, type RestoreMode } from '../../storage';
import { ConfirmDialog } from '../../ui/dialogs';
import { Icon } from '../../ui/Icon';
import { Modal } from '../../ui/Modal';
import { formatRelativeTime } from '../library/selectors';
import { downloadBlob } from '../pdf/download';
import {
  backupFileName,
  decodeBackup,
  describeBackupSet,
  encodeBackup,
  needsBackupReminder,
  readManifest,
  type BackupManifest,
  type BackupSet,
} from './backupFile';

interface Props {
  documentCount: number;
  /** Size of one backup file; overridable for tests. */
  partBytes?: number;
}

/** Sidebar section: last backup time, a reminder when it's due, and Back up / Restore. */
export function BackupSection({ documentCount, partBytes = BACKUP_PART_BYTES }: Props) {
  const [settings, updateSettings] = useSettings();
  const [backupOpen, setBackupOpen] = useState(false);
  const [restoring, setRestoring] = useState<{ files: File[]; set: BackupSet } | null>(null);
  const restoreInput = useRef<HTMLInputElement>(null);
  const { show } = useToast();

  const last = settings?.lastBackupAt ?? null;
  const due = needsBackupReminder(last, documentCount, Date.now());

  // Only manifests are read here; each file is read in full one at a time when restoring.
  const chooseRestoreFiles = async (files: File[]) => {
    try {
      const manifests: BackupManifest[] = [];
      for (const f of files) manifests.push(readManifest(new Uint8Array(await f.arrayBuffer())));
      const order = files.map((file, i) => ({ file, part: manifests[i]!.part })).sort((a, b) => a.part - b.part);
      setRestoring({ files: order.map((o) => o.file), set: describeBackupSet(manifests) });
    } catch (e) {
      show(e instanceof Error ? e.message : 'Couldn’t read that backup.', 'error');
    }
  };

  return (
    <div className={due ? 'backup-card backup-card--due' : 'backup-card'}>
      <div className="backup-card__status">
        <Icon name="import" size={16} />
        <span>
          {last === null ? 'Never backed up' : `Last backup: ${formatRelativeTime(last, Date.now()).toLowerCase()}`}
        </span>
      </div>
      {due && <p className="backup-card__hint">Your notes are only on this device. Save a backup to Files or iCloud Drive.</p>}
      <div className="backup-card__actions">
        <button type="button" className={due ? 'btn' : 'btn btn--ghost'} onClick={() => setBackupOpen(true)}>
          Back up
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => restoreInput.current?.click()}>
          Restore…
        </button>
      </div>
      {/* No `accept` filter: iPadOS greys out unknown extensions like .noteforge. */}
      <input
        ref={restoreInput}
        type="file"
        multiple
        hidden
        aria-label="Backup file to restore"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) void chooseRestoreFiles(files);
        }}
      />
      {backupOpen && (
        <BackupDialog
          partBytes={partBytes}
          onClose={() => setBackupOpen(false)}
          onSaved={() => void updateSettings({ lastBackupAt: Date.now() })}
        />
      )}
      {restoring && <RestoreDialog files={restoring.files} set={restoring.set} onClose={() => setRestoring(null)} />}
    </div>
  );
}

type PartState = { status: 'idle' } | { status: 'preparing' } | { status: 'ready'; file: File } | { status: 'saved' };

const canShareFiles = (file: File) => typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });

function BackupDialog({ partBytes, onClose, onSaved }: { partBytes: number; onClose: () => void; onSaved: () => void }) {
  const storage = useStorage();
  const { show } = useToast();
  const [plan, setPlan] = useState<BackupPlan | null>(null);
  const [states, setStates] = useState<PartState[]>([]);
  const [error, setError] = useState<string | null>(null);
  const meta = useRef({ createdAt: Date.now(), backupId: `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` });

  const prepare = async (index: number, p: BackupPlan) => {
    setStates((s) => s.map((x, i) => (i === index ? { status: 'preparing' } : x)));
    try {
      const part = p.parts[index]!;
      const snapshot = await storage.backup.snapshot(p.parts.length > 1 ? part.documentIds : undefined);
      const bytes = encodeBackup(snapshot, { ...meta.current, part: index + 1, partCount: p.parts.length });
      const name = backupFileName(new Date(meta.current.createdAt), index + 1, p.parts.length);
      const file = new File([new Uint8Array(bytes)], name, { type: 'application/octet-stream' });
      setStates((s) => s.map((x, i) => (i === index ? { status: 'ready', file } : x)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t prepare the backup.');
      setStates((s) => s.map((x, i) => (i === index ? { status: 'idle' } : x)));
    }
  };

  useEffect(() => {
    let cancelled = false;
    void storage.backup
      .planParts(partBytes)
      .then((p) => {
        if (cancelled) return;
        setPlan(p);
        setStates(p.parts.map(() => ({ status: 'idle' })));
        // A single-file backup is prepared straight away.
        if (p.parts.length === 1) void prepare(0, p);
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : 'Couldn’t plan the backup.'));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storage, partBytes]);

  // Drop the file once saved so its memory can be reclaimed before the next part is built.
  const markSaved = (index: number) =>
    setStates((s) => s.map((x, i) => (i === index ? ({ status: 'saved' } as const) : x)));

  const allSaved = states.length > 0 && states.every((x) => x.status === 'saved');
  useEffect(() => {
    if (!allSaved) return;
    onSaved();
    show(states.length === 1 ? 'Backup saved' : `All ${states.length} backup parts saved`);
    onClose();
    // Runs once, when the last part is saved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allSaved]);

  const save = async (index: number, file: File, viaShare: boolean) => {
    if (viaShare) {
      try {
        await navigator.share({ files: [file], title: file.name });
        markSaved(index);
        return;
      } catch (e) {
        // Cancelling the share sheet isn't an error; anything else falls back to a download.
        if ((e as { name?: string } | null)?.name === 'AbortError') return;
      }
    }
    downloadBlob(file, file.name);
    markSaved(index);
  };

  const single = plan?.parts.length === 1;
  const only = states[0];

  return (
    <Modal
      title="Back up your library"
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            {single ? 'Cancel' : 'Close'}
          </button>
          {single && only?.status === 'ready' && canShareFiles(only.file) && (
            <button type="button" className="btn btn--ghost" onClick={() => void save(0, only.file, false)}>
              Download instead
            </button>
          )}
          {single && only?.status === 'ready' && (
            <button type="button" className="btn" onClick={() => void save(0, only.file, canShareFiles(only.file))} data-autofocus>
              {canShareFiles(only.file) ? 'Save to Files…' : 'Download backup'}
            </button>
          )}
        </>
      }
    >
      {error && <p className="modal__message error-text">{error}</p>}
      {!plan && !error && <p className="modal__message muted">Preparing backup…</p>}
      {plan && single && (
        <p className="modal__message">
          {only?.status === 'ready' ? (
            <>
              <strong>{only.file.name}</strong> ({formatBytes(only.file.size)}) contains all your notebooks, uploaded files and
              recordings. Save it somewhere safe, like iCloud Drive. To bring your notes back, or move them to another iPad, use{' '}
              <strong>Restore</strong>.
            </>
          ) : (
            <span className="muted">Preparing backup…</span>
          )}
        </p>
      )}
      {plan && !single && (
        <>
          <p className="modal__message">
            Your library is about <strong>{formatBytes(plan.totalBytes)}</strong>, so it’s saved as{' '}
            <strong>{plan.parts.length} files</strong> to keep your iPad’s memory free. Save every part, ideally in the same
            folder. To restore, choose all the parts together.
          </p>
          <ol className="backup-parts">
            {plan.parts.map((part, i) => {
              const st = states[i];
              return (
                <li key={i} className="backup-parts__row">
                  <span className="backup-parts__label">
                    Part {i + 1} of {plan.parts.length}
                    <span className="muted"> · about {formatBytes(part.bytes)}</span>
                  </span>
                  {st?.status === 'idle' && (
                    <button type="button" className="btn btn--ghost" onClick={() => void prepare(i, plan)}>
                      Prepare
                    </button>
                  )}
                  {st?.status === 'preparing' && <span className="muted">Preparing…</span>}
                  {st?.status === 'ready' && (
                    <button type="button" className="btn" onClick={() => void save(i, st.file, canShareFiles(st.file))}>
                      {canShareFiles(st.file) ? `Save part ${i + 1}…` : `Download part ${i + 1}`}
                    </button>
                  )}
                  {st?.status === 'saved' && (
                    <span className="backup-parts__done">
                      <Icon name="check" size={18} /> Saved
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </Modal>
  );
}

function RestoreDialog({ files, set, onClose }: { files: File[]; set: BackupSet; onClose: () => void }) {
  const storage = useStorage();
  const { run } = useToast();
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const c = set.counts;
  const when = new Date(set.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

  const restore = (mode: RestoreMode) =>
    void run(
      async () => {
        // One file at a time, so only one part is ever in memory.
        for (let i = 0; i < files.length; i++) {
          if (files.length > 1) setProgress(`Restoring part ${i + 1} of ${files.length}…`);
          const { snapshot } = decodeBackup(new Uint8Array(await files[i]!.arrayBuffer()));
          await storage.backup.restore(snapshot, mode === 'replace' && i === 0 ? 'replace' : 'merge');
        }
        onClose();
      },
      mode === 'replace' ? 'Library replaced from backup' : 'Backup restored into your library',
    ).finally(() => setProgress(null));

  if (confirmReplace) {
    return (
      <ConfirmDialog
        title="Replace your library?"
        message="Everything currently on this device (notebooks, files and recordings) will be deleted and replaced by the backup. This can’t be undone."
        confirmLabel="Replace library"
        danger
        onClose={() => setConfirmReplace(false)}
        onConfirm={() => {
          setConfirmReplace(false);
          restore('replace');
        }}
      />
    );
  }

  return (
    <Modal
      title="Restore from backup"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={!!progress}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn--ghost danger-text"
            onClick={() => setConfirmReplace(true)}
            disabled={!!progress}
          >
            Replace library…
          </button>
          <button type="button" className="btn" onClick={() => restore('merge')} disabled={!!progress} data-autofocus>
            Add to my library
          </button>
        </>
      }
    >
      <p className="modal__message">
        Backup from <strong>{when}</strong>: {plural(c.notebooks, 'notebook')}, {plural(c.files, 'file')},{' '}
        {plural(c.recordings, 'recording')} and {plural(c.folders, 'folder')}
        {set.partCount > 1 ? ` (in ${set.present.length} of ${set.partCount} parts)` : ''}.
      </p>
      {set.missing.length > 0 && (
        <p className="modal__message error-text">
          Part{set.missing.length > 1 ? 's' : ''} {set.missing.join(', ')} of {set.partCount}{' '}
          {set.missing.length > 1 ? 'are' : 'is'} missing. You can restore what’s here now and add the rest later, or cancel
          and choose all the parts together.
        </p>
      )}
      {progress ? (
        <p className="modal__message muted">{progress}</p>
      ) : (
        <p className="modal__message muted">
          <strong>Add to my library</strong> keeps what’s here and brings back everything in the backup (notes that exist in
          both are reset to the backup’s version). <strong>Replace library</strong> makes this device match the backup exactly.
        </p>
      )}
    </Modal>
  );
}

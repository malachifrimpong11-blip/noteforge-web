// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StorageProvider } from '../../app/StorageContext';
import { ToastProvider } from '../../app/toasts';
import type { Storage } from '../../storage';
import { testStorage } from '../../test/helpers';
import { encodeBackup } from './backupFile';
import { BackupSection } from './BackupSection';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderSection(storage: Storage, partBytes?: number) {
  return render(
    <StorageProvider storage={storage}>
      <ToastProvider>
        <BackupSection documentCount={2} {...(partBytes ? { partBytes } : {})} />
      </ToastProvider>
    </StorageProvider>,
  );
}

describe('multi-part backup UI', () => {
  it('saves a big library part by part, then records the backup', async () => {
    const storage = testStorage();
    await storage.documents.createNotebook({ title: 'One' });
    await storage.documents.createNotebook({ title: 'Two' });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }));
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });

    const user = userEvent.setup();
    renderSection(storage, 1); // tiny parts: one notebook per part
    await user.click(screen.getByRole('button', { name: 'Back up' }));
    const dialog = await screen.findByRole('dialog', { name: 'Back up your library' });
    expect(await within(dialog).findByText(/saved as/)).toBeTruthy();
    expect(within(dialog).getByText('2 files')).toBeTruthy();

    for (const n of [1, 2]) {
      const row = within(dialog).getByText(`Part ${n} of 2`).closest('li')!;
      await user.click(within(row as HTMLElement).getByRole('button', { name: 'Prepare' }));
      await user.click(await within(row as HTMLElement).findByRole('button', { name: `Download part ${n}` }));
    }

    expect(names).toEqual([
      expect.stringMatching(/\(part 1 of 2\)\.noteforge$/),
      expect.stringMatching(/\(part 2 of 2\)\.noteforge$/),
    ]);
    expect(await screen.findByText('All 2 backup parts saved')).toBeTruthy();
    await waitFor(async () => expect((await storage.settings.get()).lastBackupAt).not.toBeNull());
  });

  it('warns about missing parts when restoring', async () => {
    const source = testStorage();
    await source.documents.createNotebook({ title: 'A' });
    const part = new File(
      [new Uint8Array(encodeBackup(await source.backup.snapshot(), { backupId: 'x', part: 2, partCount: 3 }))],
      'NoteForge backup (part 2 of 3).noteforge',
    );
    const user = userEvent.setup();
    renderSection(testStorage());
    await user.upload(screen.getByLabelText('Backup file to restore'), part);
    const dialog = await screen.findByRole('dialog', { name: 'Restore from backup' });
    expect(within(dialog).getByText(/Parts 1, 3 of 3 are missing/)).toBeTruthy();
    expect(within(dialog).getByText(/in 1 of 3 parts/)).toBeTruthy();
  });

  it('refuses files from two different backups', async () => {
    const s = testStorage();
    await s.documents.createNotebook();
    const file = async (id: string) =>
      new File([new Uint8Array(encodeBackup(await s.backup.snapshot(), { backupId: id }))], `${id}.noteforge`);
    const user = userEvent.setup();
    renderSection(testStorage());
    await user.upload(screen.getByLabelText('Backup file to restore'), [await file('first'), await file('second')]);
    expect(await screen.findByText(/come from different backups/)).toBeTruthy();
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../app/App';
import type { Storage } from '../../storage';
import { testStorage } from '../../test/helpers';

let storage: Storage;

beforeEach(() => {
  window.history.replaceState(null, '', '#/');
  storage = testStorage();
});

afterEach(() => cleanup());

const items = () => screen.getByRole('list', { name: 'Library items' });

describe('Library', () => {
  it('shows an empty state for a new library', async () => {
    render(<App storage={storage} />);
    expect(await screen.findByText('Your library is empty')).toBeTruthy();
  });

  it('creates a notebook from the dialog, opens it, and lists it after going back', async () => {
    const user = userEvent.setup();
    render(<App storage={storage} />);
    await user.click(await screen.findByRole('button', { name: /New notebook/ }));

    const dialog = screen.getByRole('dialog', { name: 'New notebook' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Title' }), 'Physics');
    await user.click(within(dialog).getByRole('button', { name: 'Grid' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Landscape' }));
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    // A notebook opens on its home: its pages and sections as folders.
    expect(await screen.findByRole('heading', { name: 'Physics' })).toBeTruthy();
    expect(window.location.hash).toMatch(/^#\/notebook\//);
    const [doc] = await storage.documents.listAll();
    expect(doc?.paper.orientation).toBe('landscape');
    expect(doc?.defaultTemplate).toBe('grid');
    const folders = await screen.findByRole('list', { name: 'Sections' });
    await user.click(within(folders).getByRole('button', { name: /All pages/ }));
    expect(await screen.findByRole('toolbar', { name: 'Drawing tools' })).toBeTruthy();
    expect(window.location.hash).toMatch(/^#\/doc\//);
    await waitFor(async () => expect((await storage.documents.get(doc!.id)).lastOpenedAt).not.toBeNull());

    // Back goes to the notebook's home, then to the library.
    await user.click(screen.getByRole('button', { name: 'Back to library' }));
    await screen.findByRole('list', { name: 'Sections' });
    await user.click(screen.getByRole('button', { name: 'Back to library' }));
    expect(await within(items()).findByText('Physics')).toBeTruthy();
  });

  it('adds sections (sub-folders) from a notebook’s home and opens one', async () => {
    const doc = await storage.documents.createNotebook({ title: 'Biology' });
    window.history.replaceState(null, '', '#/');
    const user = userEvent.setup();
    render(<App storage={storage} />);
    const library = await screen.findByRole('list', { name: 'Library items' });
    await user.click(await within(library).findByRole('button', { name: /^Biology/ }));

    await user.click(await within(await screen.findByRole('list', { name: 'Sections' })).findByRole('button', { name: /New section/ }));
    let dialog = screen.getByRole('dialog', { name: 'New section' });
    await user.type(within(dialog).getByLabelText('Name'), 'Lectures');
    await user.click(within(dialog).getByRole('button', { name: 'Create section' }));

    const folders = screen.getByRole('list', { name: 'Sections' });
    expect(await within(folders).findByRole('button', { name: /^Lectures\s*1 page/ })).toBeTruthy();
    expect(within(folders).getByRole('button', { name: /^General\s*1 page/ })).toBeTruthy();
    expect(within(folders).queryByRole('button', { name: /All pages/ })).toBeNull();

    // Rename from the long-press / more menu.
    await user.click(within(folders).getByRole('button', { name: 'More actions for General' }));
    await user.click(screen.getByRole('menuitem', { name: 'Rename or recolour…' }));
    dialog = screen.getByRole('dialog', { name: 'Edit section' });
    await user.clear(within(dialog).getByLabelText('Name'));
    await user.type(within(dialog).getByLabelText('Name'), 'Notes{Enter}');
    expect(await within(folders).findByRole('button', { name: /^Notes\s*1 page/ })).toBeTruthy();

    // Opening a section shows the editor on that section's tab.
    await user.click(within(folders).getByRole('button', { name: /^Lectures/ }));
    const tab = await screen.findByRole('tab', { name: /Lectures/ });
    expect(tab.getAttribute('aria-selected')).toBe('true');
    const lectures = (await storage.documents.get(doc.id)).sections!.find((x) => x.name === 'Lectures')!;
    expect(window.location.hash).toBe(`#/doc/${doc.id}/${lectures.id}`);
  });

  it('creates a folder, navigates into it with breadcrumbs, and creates a notebook there', async () => {
    const user = userEvent.setup();
    render(<App storage={storage} />);
    await user.click(await screen.findByRole('button', { name: 'New folder' }));
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'School{Enter}');

    await user.click(await within(items()).findByRole('button', { name: /^School/ }));
    expect(await screen.findByRole('heading', { name: 'School' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeTruthy();
    expect(screen.getByText('This folder is empty')).toBeTruthy();

    // The empty state offers its own "New notebook" button; use that one.
    const empty = screen.getByText('This folder is empty').parentElement!;
    await user.click(within(empty).getByRole('button', { name: 'New notebook' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Create' }));
    await screen.findByRole('button', { name: 'Back to library' });

    const [folder] = await storage.folders.listAll();
    const [doc] = await storage.documents.listAll();
    expect(doc?.folderId).toBe(folder?.id);
  });

  it('renames, duplicates and deletes a notebook from its menu', async () => {
    await storage.documents.createNotebook({ title: 'Draft' });
    const user = userEvent.setup();
    render(<App storage={storage} />);

    await user.click(await screen.findByRole('button', { name: 'More actions for Draft' }));
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const input = screen.getByRole('textbox', { name: 'Title' });
    await user.clear(input);
    await user.type(input, 'Final{Enter}');
    expect(await within(items()).findByText('Final')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'More actions for Final' }));
    await user.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    expect(await within(items()).findByText('Final copy')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'More actions for Final copy' }));
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(within(items()).queryByText('Final copy')).toBeNull());
    expect((await storage.documents.listAll()).map((d) => d.title)).toEqual(['Final']);
  });

  it('tags a notebook and filters by the tag from the sidebar', async () => {
    await storage.documents.createNotebook({ title: 'Cells' });
    await storage.documents.createNotebook({ title: 'Poems' });
    const user = userEvent.setup();
    render(<App storage={storage} />);

    await user.click(await screen.findByRole('button', { name: 'More actions for Cells' }));
    await user.click(screen.getByRole('menuitem', { name: 'Tags' }));
    await user.type(screen.getByRole('textbox', { name: 'Add a tag' }), 'Biology, exam');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const nav = screen.getByRole('navigation', { name: 'Library navigation' });
    await user.click(await within(nav).findByRole('button', { name: /biology/ }));
    expect(await screen.findByRole('heading', { name: '#biology' })).toBeTruthy();
    expect(within(items()).getByText('Cells')).toBeTruthy();
    expect(within(items()).queryByText('Poems')).toBeNull();
    expect((await storage.documents.listAll()).find((d) => d.title === 'Cells')?.tags).toEqual(['biology', 'exam']);
  });

  it('moves a notebook into a folder', async () => {
    const folder = await storage.folders.create({ name: 'Archive' });
    await storage.documents.createNotebook({ title: 'Old notes' });
    const user = userEvent.setup();
    render(<App storage={storage} />);

    await user.click(await screen.findByRole('button', { name: 'More actions for Old notes' }));
    await user.click(screen.getByRole('menuitem', { name: 'Move' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Archive/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Move here' }));

    await waitFor(async () =>
      expect((await storage.documents.listAll())[0]?.folderId).toBe(folder.id),
    );
    await waitFor(() => expect(within(items()).queryByText('Old notes')).toBeNull());
  });

  it('deleting the open folder returns to its parent', async () => {
    const parent = await storage.folders.create({ name: 'Parent' });
    const child = await storage.folders.create({ name: 'Child', parentId: parent.id });
    window.history.replaceState(null, '', `#/folder/${child.id}`);
    const user = userEvent.setup();
    render(<App storage={storage} />);

    await screen.findByRole('heading', { name: 'Child' });
    // Open the menu for Child from its parent's listing via the breadcrumb.
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    await user.click(within(crumbs).getByRole('button', { name: 'Parent' }));
    await user.click(await screen.findByRole('button', { name: 'More actions for Child' }));
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete folder' }));

    await waitFor(async () => expect(await storage.folders.listAll()).toHaveLength(1));
    expect(screen.getByRole('heading', { name: 'Parent' })).toBeTruthy();
  });

  it('rejects files it cannot open, with a helpful message, and creates nothing', async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<App storage={storage} />);
    await screen.findByText('Your library is empty');
    const input = screen.getByLabelText('Files to upload');
    await user.upload(input, new File(['just some text'], 'notes.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText('“notes.pdf” isn’t a PDF.')).toBeTruthy();
    await user.upload(input, new File(['x'], 'Essay.docx'));
    expect(await screen.findByText(/is a Word file/)).toBeTruthy();
    expect(await storage.documents.listAll()).toEqual([]);
  });

  it('uploads an image and opens it, ready to write on', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1600, height: 1200, close() {} }));
    try {
      const user = userEvent.setup();
      render(<App storage={storage} />);
      await screen.findByText('Your library is empty');
      await user.upload(screen.getByLabelText('Files to upload'), new File([new Uint8Array(10)], 'Board photo.png', { type: 'image/png' }));
      expect(await screen.findByRole('heading', { name: 'Board photo' })).toBeTruthy();
      const [doc] = await storage.documents.listAll();
      expect(doc?.kind).toBe('image');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uploads several dropped files into the open folder', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 800, height: 600, close() {} }));
    try {
      const folder = await storage.folders.create({ name: 'Biology' });
      window.history.replaceState(null, '', `#/folder/${folder.id}`);
      render(<App storage={storage} />);
      await screen.findByText('This folder is empty');
      const files = [
        new File([new Uint8Array(4)], 'a.jpg', { type: 'image/jpeg' }),
        new File([new Uint8Array(4)], 'b.png', { type: 'image/png' }),
      ];
      const main = document.querySelector('.library__main')!;
      const dataTransfer = { types: ['Files'], files, dropEffect: 'none' };
      fireEvent.dragEnter(main, { dataTransfer });
      expect(await screen.findByText('Drop PDFs or images to upload')).toBeTruthy();
      fireEvent.drop(main, { dataTransfer });
      await waitFor(async () => expect(await storage.documents.listInFolder(folder.id)).toHaveLength(2));
      expect(await screen.findByText('Uploaded 2 of 2 files')).toBeTruthy();
      expect(screen.queryByText('Drop PDFs or images to upload')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('lists uploaded files, wherever they are filed, in the Files section', async () => {
    const folder = await storage.folders.create({ name: 'Slides' });
    await storage.documents.createNotebook({ title: 'Handwritten' });
    await storage.files.createDocument(
      { kind: 'image', fileName: 'Diagram.png', mimeType: 'image/png', data: new ArrayBuffer(2), pixelWidth: 10, pixelHeight: 10 },
      { folderId: folder.id },
    );
    window.history.replaceState(null, '', '#/files');
    const user = userEvent.setup();
    render(<App storage={storage} />);
    expect(await screen.findByRole('heading', { name: 'Files' })).toBeTruthy();
    const list = await screen.findByRole('list', { name: 'Library items' });
    expect(await within(list).findByText('Diagram')).toBeTruthy();
    expect(within(items()).queryByText('Handwritten')).toBeNull();

    // Uploaded documents offer their original file back.
    await user.click(screen.getByRole('button', { name: 'More actions for Diagram' }));
    expect(screen.getByRole('menuitem', { name: 'Save original file' })).toBeTruthy();
  });

  it('shows an upload prompt when there are no files yet', async () => {
    window.history.replaceState(null, '', '#/files');
    render(<App storage={storage} />);
    expect(await screen.findByText('No files yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Upload files' })).toBeTruthy();
  });

  it('opens the item menu on long-press or right-click, without opening the item', async () => {
    await storage.documents.createNotebook({ title: 'Held' });
    render(<App storage={storage} />);
    const open = await within(await screen.findByRole('list', { name: 'Library items' })).findByRole('button', {
      name: /^Held/,
    });

    fireEvent.pointerDown(open, { pointerType: 'touch', clientX: 10, clientY: 10 });
    await new Promise((r) => setTimeout(r, 650));
    expect(await screen.findByRole('menu', { name: 'Actions for Held' })).toBeTruthy();
    fireEvent.pointerUp(open);
    fireEvent.click(open); // the click that ends the press is swallowed
    expect(window.location.hash).toBe('#/');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    // Right-click (or a trackpad secondary click) opens the same menu.
    fireEvent.contextMenu(open);
    expect(await screen.findByRole('menu', { name: 'Actions for Held' })).toBeTruthy();
  });

  it('a press that moves (a scroll) does not open the menu', async () => {
    await storage.documents.createNotebook({ title: 'Scrolled' });
    render(<App storage={storage} />);
    const open = await within(await screen.findByRole('list', { name: 'Library items' })).findByRole('button', {
      name: /^Scrolled/,
    });
    fireEvent.pointerDown(open, { pointerType: 'touch', clientX: 10, clientY: 10 });
    fireEvent.pointerMove(open, { pointerType: 'touch', clientX: 10, clientY: 60 });
    await new Promise((r) => setTimeout(r, 650));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('reminds you to back up, and saves a backup file', async () => {
    await storage.documents.createNotebook({ title: 'Precious' });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:backup', revokeObjectURL: () => undefined }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    try {
      const user = userEvent.setup();
      render(<App storage={storage} />);
      expect(await screen.findByText('Never backed up')).toBeTruthy();
      expect(await screen.findByText(/only on this device/)).toBeTruthy();

      await user.click(screen.getByRole('button', { name: 'Back up' }));
      const dialog = await screen.findByRole('dialog', { name: 'Back up your library' });
      // No share sheet in this browser, so it offers a download.
      await user.click(await within(dialog).findByRole('button', { name: 'Download backup' }));
      expect(click).toHaveBeenCalled();
      await waitFor(async () => expect((await storage.settings.get()).lastBackupAt).not.toBeNull());
      expect(await screen.findByText(/Last backup: just now/)).toBeTruthy();
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('restores notebooks from a backup file', async () => {
    const other = (await import('../../test/helpers')).testStorage();
    await other.documents.createNotebook({ title: 'From my old iPad' });
    const { encodeBackup } = await import('../backup/backupFile');
    const file = new File([new Uint8Array(encodeBackup(await other.backup.snapshot()))], 'NoteForge backup.noteforge');

    const user = userEvent.setup();
    render(<App storage={storage} />);
    await screen.findByText('Your library is empty');
    await user.upload(screen.getByLabelText('Backup file to restore'), file);
    const dialog = await screen.findByRole('dialog', { name: 'Restore from backup' });
    expect(within(dialog).getByText(/1 notebook, 0 files, 0 recordings/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Add to my library' }));
    expect(await within(await screen.findByRole('list', { name: 'Library items' })).findByText('From my old iPad')).toBeTruthy();
  });

  it('asks before replacing the library from a backup', async () => {
    await storage.documents.createNotebook({ title: 'Current' });
    const other = (await import('../../test/helpers')).testStorage();
    await other.documents.createNotebook({ title: 'Backed up' });
    const { encodeBackup } = await import('../backup/backupFile');
    const file = new File([new Uint8Array(encodeBackup(await other.backup.snapshot()))], 'b.noteforge');

    const user = userEvent.setup();
    render(<App storage={storage} />);
    await user.upload(await screen.findByLabelText('Backup file to restore'), file);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Replace library…' }));
    const confirm = await screen.findByRole('dialog', { name: 'Replace your library?' });
    await user.click(within(confirm).getByRole('button', { name: 'Replace library' }));
    await waitFor(async () => expect((await storage.documents.listAll()).map((d) => d.title)).toEqual(['Backed up']));
  });

  it('explains when a chosen file is not a backup', async () => {
    const user = userEvent.setup();
    render(<App storage={storage} />);
    await user.upload(await screen.findByLabelText('Backup file to restore'), new File(['hello'], 'notes.txt'));
    expect(await screen.findByText(/isn’t a NoteForge backup/)).toBeTruthy();
  });

  it('shows a not-found state for a deleted folder link', async () => {
    window.history.replaceState(null, '', '#/folder/gone');
    render(<App storage={storage} />);
    expect(await screen.findByText('Folder not found')).toBeTruthy();
  });
});

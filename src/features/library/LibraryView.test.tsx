// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

    expect(await screen.findByRole('heading', { name: 'Physics' })).toBeTruthy();
    expect(window.location.hash).toMatch(/^#\/doc\//);
    const [doc] = await storage.documents.listAll();
    expect(doc?.paper.orientation).toBe('landscape');
    expect(doc?.defaultTemplate).toBe('grid');
    await waitFor(async () => expect((await storage.documents.get(doc!.id)).lastOpenedAt).not.toBeNull());

    await user.click(screen.getByRole('button', { name: 'Back to library' }));
    expect(await within(items()).findByText('Physics')).toBeTruthy();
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

  it('rejects a file that is not a PDF without creating anything', async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<App storage={storage} />);
    await screen.findByText('Your library is empty');
    const input = screen.getByLabelText('PDF file to import');
    await user.upload(input, new File(['just some text'], 'notes.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText('That file isn’t a PDF.')).toBeTruthy();
    expect(await storage.documents.listAll()).toEqual([]);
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

  it('shows a not-found state for a deleted folder link', async () => {
    window.history.replaceState(null, '', '#/folder/gone');
    render(<App storage={storage} />);
    expect(await screen.findByText('Folder not found')).toBeTruthy();
  });
});

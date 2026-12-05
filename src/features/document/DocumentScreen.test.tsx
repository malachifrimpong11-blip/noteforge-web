// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../app/App';
import type { Storage } from '../../storage';
import { makeStroke, testStorage } from '../../test/helpers';

let storage: Storage;

beforeEach(() => {
  storage = testStorage();
  // Wide enough that the page strip starts open.
  Object.defineProperty(window, 'innerWidth', { value: 1180, configurable: true });
});

afterEach(() => cleanup());

async function openNotebook(title = 'Lecture') {
  const doc = await storage.documents.createNotebook({ title });
  window.history.replaceState(null, '', `#/doc/${doc.id}`);
  render(<App storage={storage} />);
  await screen.findByRole('heading', { name: title });
  return doc;
}

describe('Document editor', () => {
  it('shows the toolbar and page strip for a notebook', async () => {
    await openNotebook();
    expect(screen.getByRole('toolbar', { name: 'Drawing tools' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Pen' }).getAttribute('aria-checked')).toBe('true');
    expect(await screen.findByRole('button', { name: 'Page 1' })).toBeTruthy();
  });

  it('adds a page from the strip and deletes it after confirming', async () => {
    const doc = await openNotebook();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add page at end' }));
    expect(await screen.findByRole('button', { name: 'Page 2' })).toBeTruthy();
    expect((await storage.documents.get(doc.id)).pageIds).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Actions for page 2' }));
    await user.click(screen.getByRole('menuitem', { name: 'Delete page' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete page' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Page 2' })).toBeNull());
    expect((await storage.documents.get(doc.id)).pageIds).toHaveLength(1);
  });

  it('duplicates a page together with its ink', async () => {
    const doc = await openNotebook();
    await storage.strokes.apply({ put: [makeStroke(doc.pageIds[0]!, doc.id)] });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Actions for page 1' }));
    await user.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    await screen.findByRole('button', { name: 'Page 2' });
    const after = await storage.documents.get(doc.id);
    expect(await storage.strokes.listForPage(after.pageIds[1]!)).toHaveLength(1);
  });

  it('switches layout and remembers pen-only mode', async () => {
    const doc = await openNotebook();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Switch to continuous scrolling' }));
    await waitFor(async () => expect((await storage.documents.get(doc.id)).layout).toBe('continuous'));

    // Fingers draw by default; choosing pen-only sticks.
    await user.click(screen.getByRole('button', { name: /Finger drawing on/ }));
    await waitFor(async () => expect(await storage.settings.get()).toMatchObject({ penOnly: true, penOnlyChosen: true }));
  });

  it('switches to pen-only the first time an Apple Pencil touches the page', async () => {
    await openNotebook();
    await screen.findByRole('button', { name: 'Page 1' }); // the engine has its pages
    fireEvent.pointerDown(screen.getByLabelText('Page canvas'), { pointerType: 'pen', pointerId: 5, button: 0 });
    expect(await screen.findByText(/Apple Pencil detected/)).toBeTruthy();
    await waitFor(async () => expect(await storage.settings.get()).toMatchObject({ penOnly: true, penOnlyChosen: true }));
  });

  it('never overrides a mode the user chose', async () => {
    await storage.settings.update({ penOnly: false, penOnlyChosen: true });
    await openNotebook();
    fireEvent.pointerDown(screen.getByLabelText('Page canvas'), { pointerType: 'pen', pointerId: 6, button: 0 });
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByText(/Apple Pencil detected/)).toBeNull();
    expect((await storage.settings.get()).penOnly).toBe(false);
  });

  it('changes tool, colour and size, persisting the tool preset', async () => {
    await openNotebook();
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'Highlighter' }));
    // The highlighter has its own palette.
    await user.click(screen.getByRole('radio', { name: 'Colour #7ee081' }));
    await user.click(screen.getByRole('radio', { name: 'Thick' }));
    await waitFor(async () =>
      expect((await storage.settings.get()).toolPresets.highlighter).toMatchObject({ color: '#7ee081', width: 22 }),
    );
    await user.click(screen.getByRole('radio', { name: 'Eraser' }));
    expect(screen.getByRole('radio', { name: 'Partial' })).toBeTruthy();
  });
});

describe('Document editor: files and note pages', () => {
  it('adds a note page after the current page from the Add menu', async () => {
    const doc = await openNotebook();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Add page or file' }));
    await user.click(screen.getByRole('menuitem', { name: 'Note page after this one' }));
    await waitFor(async () => expect((await storage.documents.get(doc.id)).pageIds).toHaveLength(2));
  });

  it('inserts an uploaded image into the notebook after the current page', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1000, height: 500, close() {} }));
    try {
      const doc = await openNotebook();
      const user = userEvent.setup();
      await user.upload(
        screen.getByLabelText('Files to add to this notebook'),
        new File([new Uint8Array(3)], 'figure.png', { type: 'image/png' }),
      );
      await waitFor(async () => expect((await storage.documents.get(doc.id)).pageIds).toHaveLength(2));
      const pages = await storage.pages.listForDocument(doc.id);
      expect(pages[1]!.background.kind).toBe('image');
      expect(await screen.findByText('Added 1 page')).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('explains files it cannot insert', async () => {
    const doc = await openNotebook();
    const user = userEvent.setup({ applyAccept: false });
    await user.upload(screen.getByLabelText('Files to add to this notebook'), new File(['x'], 'deck.key'));
    expect(await screen.findByText(/is a Keynote file/)).toBeTruthy();
    expect((await storage.documents.get(doc.id)).pageIds).toHaveLength(1);
  });
});

describe('Document editor export', () => {
  it('exports the notebook as a PDF and hands it to the share sheet', async () => {
    const share = vi.fn(async () => undefined);
    Object.assign(navigator, { canShare: () => true, share });
    try {
      await openNotebook('Biology notes');
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Export' }));
      await user.click(screen.getByRole('menuitem', { name: 'Export as PDF' }));
      const dialog = await screen.findByRole('dialog', { name: 'Export as PDF' });
      await user.click(await within(dialog).findByRole('button', { name: 'Save to Files…' }, { timeout: 5000 }));
      const file = (share.mock.calls[0] as unknown as [ShareData])[0].files![0]!;
      expect([file.name, file.type]).toEqual(['Biology notes.pdf', 'application/pdf']);
      expect(new TextDecoder().decode((await file.arrayBuffer()).slice(0, 5))).toBe('%PDF-');
    } finally {
      delete (navigator as { share?: unknown }).share;
      delete (navigator as { canShare?: unknown }).canShare;
    }
  });
});

describe('Document editor audio', () => {
  it('explains when this browser cannot record, and stays idle', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    await openNotebook();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Record audio' }));
    expect(await screen.findByText(/can’t record audio/)).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Recording' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Record audio' })).toBeTruthy();
  });

  it('asks for https before the microphone on an insecure origin', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    await openNotebook();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Record audio' }));
    expect(await screen.findByText(/needs a secure connection/)).toBeTruthy();
  });

  it('lists saved recordings with speed and ink-sync options, and deletes them', async () => {
    const doc = await storage.documents.createNotebook({ title: 'Lecture' });
    await storage.audio.save({ documentId: doc.id, mimeType: 'audio/mp4', durationMs: 65_000, data: new ArrayBuffer(8) });
    window.history.replaceState(null, '', `#/doc/${doc.id}`);
    render(<App storage={storage} />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Recordings (1)' }));
    const panel = screen.getByRole('region', { name: 'Recordings' });
    expect(within(panel).getByRole('combobox', { name: 'Recording' }).textContent).toContain('Recording 1 · 1:05');
    expect(within(panel).getByRole('combobox', { name: 'Playback speed' }).textContent).toBe('0.75×1×1.25×1.5×2×');
    expect(within(panel).getByRole('combobox', { name: 'Ink sync' })).toBeTruthy();
    expect(within(panel).getByText('1:05')).toBeTruthy();
    // With "Tap ink to jump" on, the canvas switches to the seek tool.
    expect(screen.getByLabelText('Page canvas').getAttribute('data-tool')).toBe('seek');
    // Picking a drawing tool turns tap-to-jump off.
    await user.click(screen.getByRole('radio', { name: 'Pen' }));
    expect(screen.getByLabelText('Page canvas').getAttribute('data-tool')).toBe('pen');

    await user.click(within(panel).getByRole('button', { name: /Delete recording/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Recordings/ })).toBeNull());
    expect(await storage.audio.listForDocument(doc.id)).toEqual([]);
  });
  it('divides a notebook into sections you can switch between, edit and delete', async () => {
    const doc = await openNotebook();
    const user = userEvent.setup();
    await screen.findByRole('button', { name: 'Page 1' });

    await user.click(screen.getByRole('button', { name: 'Add page or file' }));
    await user.click(screen.getByRole('menuitem', { name: 'Divide into sections…' }));
    let dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/stay together in a section called “General”/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText('Name'), 'Homework');
    await user.click(within(dialog).getByRole('button', { name: 'Create section' }));

    // The new section opens, showing only its own (new, blank) page.
    const homework = await screen.findByRole('tab', { name: /Homework/ });
    await waitFor(() => expect(homework.getAttribute('aria-selected')).toBe('true'));
    const general = screen.getByRole('tab', { name: /General/ });
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Page \d+$/ })).toHaveLength(1));

    // New pages go into the open section.
    await user.click(screen.getByRole('button', { name: 'Add page at end' }));
    await screen.findByRole('button', { name: 'Page 2' });
    await user.click(general);
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Page \d+$/ })).toHaveLength(1));
    expect(general.textContent).toContain('1');

    // Move General's page into Homework: General is left empty.
    await user.click(screen.getByRole('button', { name: 'Actions for page 1' }));
    await user.click(screen.getByRole('menuitem', { name: 'Move to “Homework”' }));
    expect(await screen.findByText(/has no pages yet/)).toBeTruthy();
    expect((await storage.pages.get(doc.pageIds[0]!)).sectionId).toBe((await storage.documents.get(doc.id)).sections![1]!.id);

    // Rename it, then delete it.
    await user.click(screen.getByRole('button', { name: 'Actions for section General' }));
    await user.click(screen.getByRole('menuitem', { name: 'Rename or recolour…' }));
    dialog = screen.getByRole('dialog');
    await user.clear(within(dialog).getByLabelText('Name'));
    await user.type(within(dialog).getByLabelText('Name'), 'Old notes');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await screen.findByRole('tab', { name: /Old notes/ });

    await user.click(screen.getByRole('button', { name: 'Actions for section Old notes' }));
    await user.click(screen.getByRole('menuitem', { name: 'Delete section' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete section' }));
    await waitFor(() => expect(screen.queryByRole('tab', { name: /Old notes/ })).toBeNull());
    expect((await storage.documents.get(doc.id)).sections?.map((x) => x.name)).toEqual(['Homework']);
    // Back on Homework, with all three pages.
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Page \d+$/ })).toHaveLength(3));
  });
});

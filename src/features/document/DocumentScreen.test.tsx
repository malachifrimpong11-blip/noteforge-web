// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

    await user.click(screen.getByRole('button', { name: /Pen only/ }));
    await waitFor(async () => expect((await storage.settings.get()).penOnly).toBe(false));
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

// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../app/toasts';
import { SaveFileDialog, type SaveJob } from './SaveFileDialog';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (navigator as { share?: unknown }).share;
  delete (navigator as { canShare?: unknown }).canShare;
});

const job = (file = new File(['%PDF-1.7'], 'Lecture.pdf', { type: 'application/pdf' })): SaveJob => ({
  title: 'Export as PDF',
  prepare: async () => file,
});

function renderDialog(j: SaveJob, onClose = vi.fn()) {
  render(
    <ToastProvider>
      <SaveFileDialog job={j} onClose={onClose} />
    </ToastProvider>,
  );
  return onClose;
}

describe('SaveFileDialog', () => {
  it('saves through the iPad share sheet ("Save to Files") when available', async () => {
    const share = vi.fn(async () => undefined);
    Object.assign(navigator, { canShare: () => true, share });
    const onClose = renderDialog(job());
    const user = userEvent.setup();
    expect(await screen.findByText(/Lecture.pdf/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save to Files…' }));
    expect(share).toHaveBeenCalledTimes(1);
    const shared = (share.mock.calls[0] as unknown as [ShareData])[0].files![0]!;
    expect([shared.name, shared.type]).toEqual(['Lecture.pdf', 'application/pdf']);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('keeps the dialog open if the share sheet is dismissed', async () => {
    Object.assign(navigator, { canShare: () => true, share: vi.fn(async () => Promise.reject(new DOMException('x', 'AbortError'))) });
    const onClose = renderDialog(job());
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Save to Files…' }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('downloads where file sharing is not available', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }));
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    const onClose = renderDialog(job());
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Download' }));
    expect(names).toEqual(['Lecture.pdf']);
    expect(onClose).toHaveBeenCalled();
  });

  it('explains a failure to prepare the file', async () => {
    renderDialog({ title: 'Export as PDF', prepare: () => Promise.reject(new Error('Out of memory')) });
    expect(await screen.findByText('Out of memory')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Save to Files|Download/ })).toBeNull();
  });
});

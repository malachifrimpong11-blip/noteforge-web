// Gives Node a spec-compliant in-memory IndexedDB for storage tests.
import 'fake-indexeddb/auto';

// jsdom has no layout or canvas. Stub what the editor touches so screens can
// mount in UI tests; drawing itself is covered by the pure geometry tests.
if (typeof window !== 'undefined') {
  if (!('ResizeObserver' in window)) {
    class ResizeObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub;
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub;
  }
  // jsdom logs "not implemented" for getContext; returning null is what the engine handles.
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
}

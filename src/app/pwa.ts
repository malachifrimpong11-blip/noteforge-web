import { useEffect, useState } from 'react';

/** True when launched from the Home Screen (iPadOS uses navigator.standalone). */
export function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true;
}

/**
 * Registers the service worker (production builds only) and reports when a new
 * version has taken over. New versions install and activate on their own; the
 * open page keeps running the version it started with (the server keeps older
 * builds' files), and the user reloads when convenient, so an update never
 * interrupts writing or a recording.
 */
export function useServiceWorkerUpdate(): { updateReady: boolean; applyUpdate: () => void } {
  const [updateReady, setUpdateReady] = useState(false);

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    // On a first visit the worker claims the page too; that isn't an update.
    const hadController = !!navigator.serviceWorker.controller;
    const onControllerChange = () => {
      if (hadController) setUpdateReady(true);
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    let onVisible: (() => void) | null = null;
    void navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .then((reg) => {
        // A worker from an older version may still be waiting for permission to take over.
        if (reg.waiting && navigator.serviceWorker.controller) reg.waiting.postMessage('SKIP_WAITING');
        // Check for a new version when the app comes back to the foreground.
        onVisible = () => {
          if (document.visibilityState === 'visible') void reg.update().catch(() => undefined);
        };
        document.addEventListener('visibilitychange', onVisible);
      })
      .catch((e: unknown) => {
        // Expected on untrusted HTTPS (e.g. the self-signed dev certificate): no offline mode.
        console.warn('Service worker not registered:', e);
      });

    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      if (onVisible) document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return { updateReady, applyUpdate: () => window.location.reload() };
}

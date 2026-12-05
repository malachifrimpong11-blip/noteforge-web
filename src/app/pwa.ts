import { useEffect, useState } from 'react';

/** True when launched from the Home Screen (iPadOS uses navigator.standalone). */
export function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true;
}

/**
 * Registers the service worker (production builds only) and reports when a new
 * version has been downloaded. The new version waits until the user chooses to
 * reload, so an update never interrupts writing or a recording.
 */
export function useServiceWorkerUpdate(): { updateReady: boolean; applyUpdate: () => void } {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    let reloading = false;
    // On a first visit the new worker claims the page too; that's not an update, so
    // only reload when an older version was already running this page.
    const hadController = !!navigator.serviceWorker.controller;
    const onControllerChange = () => {
      if (reloading || !hadController) return;
      reloading = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    void navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .then((reg) => {
        // An update only matters if a previous version already controls the page.
        const offer = (w: ServiceWorker | null) => {
          if (w && navigator.serviceWorker.controller) setWaiting(w);
        };
        offer(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          w?.addEventListener('statechange', () => {
            if (w.state === 'installed') offer(w);
          });
        });
        // Check for a new version when the app comes back to the foreground.
        const onVisible = () => {
          if (document.visibilityState === 'visible') void reg.update().catch(() => undefined);
        };
        document.addEventListener('visibilitychange', onVisible);
      })
      .catch((e: unknown) => {
        // Expected on untrusted HTTPS (e.g. the self-signed dev certificate): no offline mode.
        console.warn('Service worker not registered:', e);
      });

    return () => navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
  }, []);

  return {
    updateReady: waiting !== null,
    applyUpdate: () => waiting?.postMessage('SKIP_WAITING'),
  };
}

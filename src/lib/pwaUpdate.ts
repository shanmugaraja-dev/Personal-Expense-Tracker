/**
 * PWA Service Worker registration & latest production build detection utilities.
 */

let lastResumeCheckAt = 0;

function getLoadedAssetScripts(): string[] {
  if (typeof document === 'undefined') return [];
  const scripts = Array.from(
    document.querySelectorAll<HTMLScriptElement>('script[type="module"][src*="/assets/"]')
  );
  return scripts
    .map((s) => s.getAttribute('src') || '')
    .filter(Boolean);
}

function extractEntryScriptsFromHtml(html: string): string[] {
  const matches: string[] = [];
  const regex = /<script[^>]+src=["']([^"']*\/assets\/[^"']+\.js)["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(html)) !== null) {
    if (m[1]) matches.push(m[1]);
  }
  return matches;
}

export function initPwaUpdater(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        console.log('[PWA] Service Worker registered with scope:', reg.scope);
      })
      .catch((err) => {
        console.warn('[PWA] Service Worker registration failed:', err);
      });
  });

  // Check silently for a new service worker when returning to the app after > 60s
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now - lastResumeCheckAt < 60_000) return;
    lastResumeCheckAt = now;
    void navigator.serviceWorker
      .getRegistration()
      .then((reg) => reg?.update().catch(() => {}))
      .catch(() => {});
  });
}

async function waitForInstallingWorker(worker: ServiceWorker): Promise<void> {
  if (worker.state === 'installed' || worker.state === 'activated' || worker.state === 'redundant') {
    return;
  }
  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, 3500);
    const onStateChange = () => {
      if (
        worker.state === 'installed' ||
        worker.state === 'activated' ||
        worker.state === 'redundant'
      ) {
        window.clearTimeout(timer);
        worker.removeEventListener('statechange', onStateChange);
        resolve();
      }
    };
    worker.addEventListener('statechange', onStateChange);
  });
}

/**
 * Checks whether a newer production build is live on the server.
 * Combines Service Worker `reg.update()` with a no-store `/index.html` asset hash check.
 */
export async function checkForAppUpdate(): Promise<{ updateAvailable: boolean }> {
  if (typeof window === 'undefined' || !navigator.onLine) {
    return { updateAvailable: false };
  }

  let updateAvailable = false;

  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update().catch(() => {});
        if (reg.installing) {
          await waitForInstallingWorker(reg.installing);
          updateAvailable = true;
        }
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          updateAvailable = true;
        }
      }
    } catch {
      // Fallback to index.html bundle hash check below
    }
  }

  // Fallback check: compare currently running /assets/index-*.js against fresh /index.html
  if (!updateAvailable) {
    try {
      const loadedScripts = getLoadedAssetScripts();
      if (loadedScripts.length > 0) {
        const res = await fetch(`/index.html?v=${Date.now()}`, {
          cache: 'no-store',
          headers: { 'Cache-Control': 'no-cache' },
        });
        if (res.ok) {
          const html = await res.text();
          const serverScripts = extractEntryScriptsFromHtml(html);
          if (
            serverScripts.length > 0 &&
            serverScripts.some((src) => !loadedScripts.includes(src))
          ) {
            updateAvailable = true;
          }
        }
      }
    } catch {
      // Ignore network/offline check errors
    }
  }

  return { updateAvailable };
}

/**
 * Clears cached shell entries and reloads into the newest production bundle.
 */
export async function applyAppUpdateAndReload(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith('moneymanager-'))
          .map((k) => caches.delete(k))
      );
    }
  } catch {
    // Proceed with reload regardless
  }
  window.location.reload();
}

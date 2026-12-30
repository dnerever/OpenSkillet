import { useSyncExternalStore } from 'react';

/**
 * The page's half of offline support; `public/sw.js` is the other half.
 *
 * Registered only in a production build: in development Vite serves modules
 * that no list could name in advance, and a worker caching them would serve
 * yesterday's code to the person editing today's. `MODE`, not `PROD`: `PROD`
 * follows `NODE_ENV`, and the repo's `.env` sets that to development for the
 * API — a local `vite build` would quietly ship without offline support.
 */
export function registerOfflineSupport(): void {
  if (import.meta.env.MODE !== 'production' || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(`/sw.js?build=${__BUILD_ID__}`).catch(() => {
      // No offline copies this visit; everything else works as before.
    });
  });
}

/**
 * Throws away every recipe and photo this browser kept. Called on signing out
 * and on deleting an account: a private recipe you opened is in that cache,
 * and the next person to use this browser should not find it there.
 */
export async function clearOfflineCopies(): Promise<void> {
  if (!('caches' in window)) return;
  await Promise.all([
    ...['openskillet-recipes', 'openskillet-media'].map((name) => caches.delete(name)),
    replaceShell(),
  ]);
}

/**
 * The offline shell is a page's HTML, and older workers saved whichever page
 * was opened last, private recipe title and all. The front page is the same
 * for everyone, so it is what takes the shell's place.
 */
async function replaceShell(): Promise<void> {
  try {
    const names = (await caches.keys()).filter((name) => name.startsWith('openskillet-app-'));
    if (names.length === 0) return;
    const front = await fetch('/', { cache: 'no-store', credentials: 'omit' });
    await Promise.all(
      names.map(async (name) => {
        const cache = await caches.open(name);
        if (front.ok) await cache.put('/__shell', front.clone());
        else await cache.delete('/__shell');
      }),
    );
  } catch {
    // Offline while signing out: the shell stays until the next deploy replaces it.
  }
}

const subscribe = (onChange: () => void) => {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
};

/** Whether the browser believes it has a network. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}

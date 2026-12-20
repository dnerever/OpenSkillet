import { useSyncExternalStore } from 'react';

/**
 * The same 64rem the stylesheet calls wide, asked in JavaScript.
 *
 * Kept here as one constant rather than typed into a component, because a
 * layout that changes shape at one width and changes behaviour at another is
 * a layout with a gap in it — a docked ingredients rail that the keyboard
 * still treats as a modal sheet, say.
 *
 * `useSyncExternalStore` would be the tidier hook for this, but it has to
 * answer during render on the server too, and this app has no server render to
 * answer for; a listener and a piece of state say the same thing in fewer
 * moving parts.
 */
const WIDE = '(min-width: 64rem)';

function subscribe(onChange: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function getSnapshot() {
  return window.matchMedia(WIDE).matches;
}

export function useWide(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

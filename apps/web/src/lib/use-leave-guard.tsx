import { useBlocker } from '@tanstack/react-router';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { useFeedback } from '../components/Feedback.tsx';

/**
 * Asks before leaving a page with work on it that has not been sent anywhere:
 * a link, Back, or closing the tab.
 *
 * `allow` lifts the guard for the navigation a successful save makes itself —
 * by then the work is safe, and asking "leave without saving?" on the way to
 * the thing just saved would be absurd.
 */
export function useLeaveGuard(dirty: boolean, message: string) {
  const { confirm } = useFeedback();
  const allowed = useRef(false);
  const dirtyRef = useRef(dirty);
  useLayoutEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  const blocking = () => dirtyRef.current && !allowed.current;

  useBlocker({
    shouldBlockFn: async () =>
      blocking() &&
      !(await confirm({
        title: 'Leave this page?',
        body: <p>{message}</p>,
        confirm: 'Leave',
        cancel: 'Keep editing',
      })),
    // The browser writes its own words for this one; it only needs a yes.
    enableBeforeUnload: blocking,
  });

  return useCallback(() => {
    allowed.current = true;
  }, []);
}

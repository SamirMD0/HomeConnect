import { useCallback, useRef } from 'react';

/**
 * Lets one save through at a time. A disabled button only takes effect after a
 * render, which a fast double click beats.
 */
export function useSingleSubmit() {
  const running = useRef(false);
  return useCallback(
    <A extends unknown[]>(save: (...args: A) => unknown) =>
      async (...args: A): Promise<void> => {
        if (running.current) {
          // A skipped form submit must still not reload the page.
          (args[0] as { preventDefault?: () => void } | undefined)?.preventDefault?.();
          return;
        }
        running.current = true;
        try {
          await save(...args);
        } finally {
          running.current = false;
        }
      },
    [],
  );
}

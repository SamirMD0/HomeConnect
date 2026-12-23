import { useEffect, useRef, useState } from 'react';

/**
 * Print every matching row, not only the page on screen: `print` loads them, the
 * page renders `rows` in place of its current page, and the print dialog opens
 * once they are drawn. The list goes back to its page when printing ends.
 */
export function usePrintAll<T>(load: () => Promise<T[]>, onError: () => void) {
  const [rows, setRows] = useState<T[] | null>(null);
  const loading = useRef(false);

  useEffect(() => {
    if (!rows) return undefined;
    const done = () => setRows(null);
    window.addEventListener('afterprint', done);
    window.print();
    return () => window.removeEventListener('afterprint', done);
  }, [rows]);

  const print = async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      setRows(await load());
    } catch {
      onError();
    } finally {
      loading.current = false;
    }
  };

  return { rows, print };
}

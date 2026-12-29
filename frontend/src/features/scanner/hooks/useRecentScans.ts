import { useCallback, useEffect, useState } from 'react';
import { RecentScan } from '../types/scanner.types';
import { appendRecentScan } from '../utils/scan-intent';

/**
 * The one recent-scans list, fed by both the desk scanner and any paired phone.
 *
 * Lifted out of `useScannerLookup` so the two sources cannot end up with
 * separate histories that disagree about what was scanned and when.
 *
 * Session state on purpose: it is a counter convenience, not an audit trail,
 * and the server keeps its own capped history.
 */
export function useRecentScans(storageKey?: string) {
  // With a key the list outlives leaving the page, so Back finds it again.
  const [scans, setScans] = useState<RecentScan[]>(() => readStored(storageKey));
  useEffect(() => {
    if (storageKey) sessionStorage.setItem(storageKey, JSON.stringify(scans));
  }, [scans, storageKey]);

  // `appendRecentScan` owns the ordering, the cap, and the duplicate guard.
  const add = useCallback((scan: RecentScan) => setScans((current) => appendRecentScan(current, scan)), []);

  const clear = useCallback(() => setScans([]), []);

  return { scans, add, clear };
}

function readStored(key: string | undefined): RecentScan[] {
  if (!key) return [];
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? (value as RecentScan[]) : [];
  } catch {
    return [];
  }
}

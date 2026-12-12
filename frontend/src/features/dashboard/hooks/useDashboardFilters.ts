import { useEffect, useMemo, useState } from 'react';
import type { DashboardQueryParams } from '../types';

const HIDE_NUMBERS_KEY = 'homeconnect.dashboard.hideNumbers';

/**
 * Range filter and "hide numbers" switch shared by every dashboard page.
 * The hide-numbers choice is a per-device preference; nothing is protected by it.
 */
export function useDashboardFilters() {
  const [numbersHidden, setNumbersHidden] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(HIDE_NUMBERS_KEY) === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(HIDE_NUMBERS_KEY, numbersHidden ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
  }, [numbersHidden]);

  const [query, setQuery] = useState<DashboardQueryParams>({ range: 'month', includeArchived: false });
  // A custom range with a missing end falls back to the month until both dates are set.
  const effectiveQuery = useMemo(
    () =>
      query.range === 'custom' && (!query.from || !query.to)
        ? { ...query, range: 'month' as const, from: undefined, to: undefined }
        : query,
    [query]
  );

  return {
    query,
    setQuery,
    effectiveQuery,
    numbersHidden,
    toggleNumbers: () => setNumbersHidden((value) => !value),
  };
}

export type DashboardFilters = ReturnType<typeof useDashboardFilters>;

import { useEffect, useMemo, useState } from 'react';
import type { DashboardQueryParams, DashboardRangePreset } from '../types';

const HIDE_NUMBERS_KEY = 'homeconnect.dashboard.hideNumbers';

/**
 * The date range is shared by every dashboard page for the current app session,
 * so switching from Sales to Customers keeps the range the user just picked.
 * It resets to this month when the app restarts.
 */
export const DASHBOARD_QUERY_KEY = 'homeconnect.dashboard.query';

const RANGE_PRESETS: readonly DashboardRangePreset[] = ['today', 'week', 'month', 'quarter', 'year', 'custom'];

type QueryStorage = Pick<Storage, 'getItem' | 'setItem'>;

function defaultQuery(): DashboardQueryParams {
  return { range: 'month', includeArchived: false };
}

export function parseStoredDashboardQuery(raw: string | null): DashboardQueryParams {
  if (!raw) return defaultQuery();
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return defaultQuery();
    const stored = value as Record<string, unknown>;
    if (!RANGE_PRESETS.includes(stored.range as DashboardRangePreset)) return defaultQuery();
    const query: DashboardQueryParams = {
      range: stored.range as DashboardRangePreset,
      includeArchived: stored.includeArchived === true,
    };
    if (query.range === 'custom') {
      if (typeof stored.from === 'string') query.from = stored.from;
      if (typeof stored.to === 'string') query.to = stored.to;
    }
    return query;
  } catch {
    return defaultQuery();
  }
}

export function storeDashboardQuery(storage: QueryStorage, query: DashboardQueryParams): void {
  storage.setItem(DASHBOARD_QUERY_KEY, JSON.stringify(query));
}

function loadQuery(): DashboardQueryParams {
  try {
    return parseStoredDashboardQuery(window.sessionStorage.getItem(DASHBOARD_QUERY_KEY));
  } catch {
    return defaultQuery();
  }
}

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

  const [query, setQueryState] = useState<DashboardQueryParams>(loadQuery);
  const setQuery = (next: DashboardQueryParams) => {
    setQueryState(next);
    try {
      storeDashboardQuery(window.sessionStorage, next);
    } catch {
      /* storage unavailable: the range still applies to this page */
    }
  };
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

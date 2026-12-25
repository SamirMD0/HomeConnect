import { useCallback, useEffect, useState } from 'react';

export const DEFAULT_PAGE_SIZE = 10;

export interface ListQueryState {
  search: string;
  filters: Record<string, string>;
  sort: string;
  direction: 'asc' | 'desc';
  dateFrom: string;
  dateTo: string;
  page: number;
  pageSize: number;
}

interface Options {
  /** Names the list, e.g. "sales-orders". */
  listKey: string;
  userId: string | undefined;
  /** Everything outside the toolbar that changes the result: branch, role, currency, date basis. */
  scope?: Record<string, string | undefined>;
  defaults?: Partial<ListQueryState>;
  /** Filters naming a record of the current scope, e.g. a supplier of one branch: cleared when the scope changes. */
  scopedFilters?: readonly string[];
  /** False for a view a link asked for: it starts from `defaults` and never replaces what the user saved. */
  remember?: boolean;
}

const BLANK: ListQueryState = {
  search: '', filters: {}, sort: '', direction: 'asc', dateFrom: '', dateTo: '', page: 1, pageSize: DEFAULT_PAGE_SIZE,
};

function load(key: string): { scope: string; query: Partial<ListQueryState> } | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    return saved && typeof saved.query === 'object' ? saved : null;
  } catch {
    return null;
  }
}

/**
 * The one query behind a list: its rows, filtered total and export all read from
 * it. Changing anything but the page returns to page one, the state survives a
 * visit to a detail page, and both the saved state and the cache key belong to
 * the signed-in user.
 */
export function useListQuery({ listKey, userId, scope = {}, defaults, scopedFilters = [], remember = true }: Options) {
  const key = `homeconnect.list.${userId}.${listKey}`;
  const signature = JSON.stringify(scope);
  const initial = { ...BLANK, ...defaults };
  const rescope = (query: ListQueryState): ListQueryState => ({
    ...query,
    page: 1,
    filters: Object.fromEntries(Object.entries(query.filters).filter(([name]) => !scopedFilters.includes(name))),
  });
  const read = () => {
    const saved = remember ? load(key) : null;
    const query = { ...initial, ...saved?.query };
    return { key, signature, query: saved && saved.scope !== signature ? rescope(query) : query };
  };
  const [state, setState] = useState(read);

  // Another user, list or scope: adjust during render so no stale page is ever requested.
  if (state.key !== key) setState(read());
  else if (state.signature !== signature) setState({ key, signature, query: rescope(state.query) });

  const query = state.query;

  useEffect(() => {
    if (!remember) return;
    try {
      sessionStorage.setItem(state.key, JSON.stringify({ scope: state.signature, query: state.query }));
    } catch {
      // Keep the in-memory state when browser storage is unavailable.
    }
  }, [state, remember]);

  const update = useCallback((patch: Partial<Omit<ListQueryState, 'page'>>) => {
    setState((current) => ({ ...current, query: { ...current.query, ...patch, page: 1 } }));
  }, []);
  const setPage = useCallback((page: number) => {
    setState((current) => ({ ...current, query: { ...current.query, page } }));
  }, []);

  /** Call with the result's page count, or undefined while it loads: a saved page past the end moves back. */
  const clampPage = (totalPages: number | undefined) => {
    if (totalPages !== undefined && query.page > Math.max(1, totalPages)) setPage(Math.max(1, totalPages));
  };

  return { query, update, setPage, clampPage, queryKey: ['list', listKey, userId, scope, query] as const };
}

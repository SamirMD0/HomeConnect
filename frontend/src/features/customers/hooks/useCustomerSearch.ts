import { useEffect, useState } from 'react';
import { CustomerListParams } from '../api/customers.api';
import { saveCustomerSearch } from '../utils/customer-search-history';
import * as customerHooks from './useCustomers';

export const CUSTOMER_SEARCH_DEBOUNCE_MS = 300;

export function useCustomerSearch(
  params: Omit<CustomerListParams, 'search'> = {},
  /** For a page that keeps the typed text itself, e.g. to restore it on return. */
  controlled?: { query: string; setQuery: (query: string) => void },
) {
  const [own, setOwn] = useState('');
  const query = controlled?.query ?? own;
  const setQuery = controlled?.setQuery ?? setOwn;
  const [debouncedQuery, setDebouncedQuery] = useState(query.trim());
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), CUSTOMER_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);
  const customers = customerHooks.useCustomers({ ...params, search: debouncedQuery });
  const noResults = Boolean(debouncedQuery && customers.data && customers.data.data.length === 0 && !customers.isFetching);
  const suggestions = typeof customerHooks.useCustomerSearchSuggestions === 'function'
    ? customerHooks.useCustomerSearchSuggestions(debouncedQuery, noResults)
    : { data: undefined };
  useEffect(() => {
    if (debouncedQuery.length >= 2 && customers.data && !customers.isFetching) saveCustomerSearch(debouncedQuery);
  }, [debouncedQuery, customers.data, customers.isFetching]);
  return { query, setQuery, debouncedQuery, customers, suggestions };
}

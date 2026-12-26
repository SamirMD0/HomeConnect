import { QueryClient } from '@tanstack/react-query';
import { HcApiError } from '../api/hc-client';
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Most reads come from the phone's own copy, and the shop PC needs no
      // internet: without a signal they must still run, not wait for one.
      networkMode: 'always',
      refetchOnReconnect: true,
      staleTime: 30_000,
      retry: (attempt, error) =>
        attempt < 2 &&
        error instanceof HcApiError &&
        (error.kind === 'NETWORK' || (error.status ?? 0) >= 500),
    },
    mutations: { networkMode: 'always', retry: false },
  },
});
export async function clearQueryCache() {
  await queryClient.cancelQueries();
  queryClient.clear();
}

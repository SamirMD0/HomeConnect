import { useQueryClient } from '@tanstack/react-query';

/** A refused request (wrong branch, not allowed) is said at once; only faults that may pass are tried again. */
export function useReportRetry() {
  const chosen = useQueryClient().getDefaultOptions().queries?.retry;
  return chosen ?? ((failures: number, error: unknown) => {
    const status = (error as { response?: { status?: number } } | null)?.response?.status ?? 0;
    return failures < 3 && !(status >= 400 && status < 500);
  });
}

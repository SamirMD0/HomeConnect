import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { printJobsApi, type PrintJobStatus } from './print-jobs.api';

const KEY = ['print-jobs'] as const;

/** A refusal is shown at once; only a lost answer is tried once more. */
const retry = (count: number, error: unknown) => {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  return (status === undefined || status >= 500) && count < 1;
};
export function usePrintJobs(status: PrintJobStatus | 'ALL', page: number, pageSize: number) {
  return useQuery({ queryKey: [...KEY, 'list', status, page, pageSize], queryFn: () => printJobsApi.list(status, page, pageSize), refetchInterval: 20_000, staleTime: 10_000, retry });
}
/** Requests waiting on the branches this user can see: the sidebar badge. */
export function usePrintJobsWaitingCount(): number {
  const query = useQuery({ queryKey: [...KEY, 'summary'], queryFn: printJobsApi.summary, refetchInterval: 30_000, staleTime: 15_000, retry: false });
  return query.isError ? 0 : query.data?.waiting ?? 0;
}
export function usePrintJob(id: string | null) {
  return useQuery({ queryKey: [...KEY, 'one', id], queryFn: () => printJobsApi.get(id!), enabled: Boolean(id), retry: false, refetchInterval: 20_000 });
}
export function usePrintJobActions() {
  const client = useQueryClient();
  // After a refusal too: the request was probably handled by someone else.
  const done = () => client.invalidateQueries({ queryKey: KEY });
  return {
    markPrinted: useMutation({ mutationFn: (id: string) => printJobsApi.markPrinted(id), onSettled: done }),
    dismiss: useMutation({ mutationFn: (input: { id: string; reason?: string }) => printJobsApi.dismiss(input.id, input.reason), onSettled: done }),
  };
}

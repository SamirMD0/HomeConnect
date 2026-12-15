import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { printJobsApi, type PrintJobStatus } from './print-jobs.api';

const KEY = ['print-jobs'] as const;

export function usePrintJobs(status: PrintJobStatus | 'ALL') {
  return useQuery({ queryKey: [...KEY, 'list', status], queryFn: () => printJobsApi.list(status), refetchInterval: 20_000, staleTime: 10_000 });
}
/** Requests waiting on the branches this user can see: the sidebar badge. */
export function usePrintJobsWaitingCount(): number {
  const query = useQuery({ queryKey: [...KEY, 'summary'], queryFn: printJobsApi.summary, refetchInterval: 30_000, staleTime: 15_000, retry: false });
  return query.isError ? 0 : query.data?.waiting ?? 0;
}
export function usePrintJob(id: string | null) {
  return useQuery({ queryKey: [...KEY, 'one', id], queryFn: () => printJobsApi.get(id!), enabled: Boolean(id), retry: false });
}
export function usePrintJobActions() {
  const client = useQueryClient();
  const done = () => client.invalidateQueries({ queryKey: KEY });
  return {
    markPrinted: useMutation({ mutationFn: (id: string) => printJobsApi.markPrinted(id), onSuccess: done }),
    dismiss: useMutation({ mutationFn: (input: { id: string; reason?: string }) => printJobsApi.dismiss(input.id, input.reason), onSuccess: done }),
  };
}

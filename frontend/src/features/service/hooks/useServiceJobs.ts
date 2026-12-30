import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AUDIT_PAGE_SIZE, serviceJobsApi } from '../api/service-jobs.api';
import { CreateServiceJobInput, ServiceJobFilters, UpdateServiceJobInput } from '../types/service.types';
import { answerLost } from '../../treasury/extras-page';

export const serviceJobKeys = {
  all: ['service-jobs'] as const,
  list: (filters: ServiceJobFilters) => [...serviceJobKeys.all, 'list', filters] as const,
  detail: (id: string) => [...serviceJobKeys.all, 'detail', id] as const,
  customer: (id: string, filters: ServiceJobFilters) => [...serviceJobKeys.all, 'customer', id, filters] as const,
  summary: () => [...serviceJobKeys.all, 'summary'] as const,
};

/** A refusal is said at once; only an unanswered read is tried once more. */
export const readRetry = {
  retry: (count: number, error: unknown) => answerLost(error) && count < 1,
  retryDelay: 300,
};

export function useServiceJobs(filters: ServiceJobFilters = {}) { return useQuery({ queryKey: serviceJobKeys.list(filters), queryFn: () => serviceJobsApi.list(filters), placeholderData: keepPreviousData, ...readRetry }); }
export function useCustomerServiceJobs(customerId: string, filters: ServiceJobFilters = {}) { return useQuery({ queryKey: serviceJobKeys.customer(customerId, filters), queryFn: () => serviceJobsApi.listCustomer(customerId, filters), enabled: Boolean(customerId), ...readRetry }); }
export function useServiceJob(id: string) { return useQuery({ queryKey: serviceJobKeys.detail(id), queryFn: () => serviceJobsApi.get(id), enabled: Boolean(id), ...readRetry }); }
export function useServiceSummary() { return useQuery({ queryKey: serviceJobKeys.summary(), queryFn: serviceJobsApi.summary, refetchInterval: 30000, ...readRetry }); }
export function useServiceAudit(id: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [...serviceJobKeys.detail(id), 'audit'],
    queryFn: ({ pageParam }) => serviceJobsApi.audit(id, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.length === AUDIT_PAGE_SIZE ? pages.length + 1 : undefined),
    enabled: Boolean(id) && enabled,
    ...readRetry,
  });
}

export function useRepairers(enabled: boolean) { return useQuery({ queryKey: [...serviceJobKeys.all, 'repairers'], queryFn: serviceJobsApi.repairers, enabled, ...readRetry }); }
export function useJobSuppliers(id: string, search: string, enabled: boolean) { return useQuery({ queryKey: [...serviceJobKeys.detail(id), 'suppliers', search], queryFn: () => serviceJobsApi.suppliers(id, search), placeholderData: keepPreviousData, enabled, ...readRetry }); }

function useRefreshServiceJobs() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: serviceJobKeys.all });
}
export function useCreateServiceJob() { const refresh = useRefreshServiceJobs(); return useMutation({ mutationFn: (input: CreateServiceJobInput & { idempotencyKey?: string }) => serviceJobsApi.create(input), onSuccess: refresh }); }
export function useUpdateServiceJob(id: string) { const refresh = useRefreshServiceJobs(); return useMutation({ mutationFn: (input: UpdateServiceJobInput) => serviceJobsApi.update(id, input), onSuccess: refresh }); }
export function useChangeServiceStatus(id: string) { const refresh = useRefreshServiceJobs(); return useMutation({ mutationFn: (input: Parameters<typeof serviceJobsApi.status>[1]) => serviceJobsApi.status(id, input), onSuccess: refresh }); }
export function useCancelServiceJob(id: string) { const refresh = useRefreshServiceJobs(); return useMutation({ mutationFn: (input: Parameters<typeof serviceJobsApi.cancel>[1]) => serviceJobsApi.cancel(id, input), onSuccess: refresh }); }
export function useReopenServiceJob(id: string) { const refresh = useRefreshServiceJobs(); return useMutation({ mutationFn: (input: Parameters<typeof serviceJobsApi.reopen>[1]) => serviceJobsApi.reopen(id, input), onSuccess: refresh }); }

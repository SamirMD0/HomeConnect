import { useQuery } from '@tanstack/react-query';
import { useReportRetry } from './useReportRetry';
import { reportRowsApi } from '../api/report-rows.api';
import type { ReportRowsQuery, ReportSlice } from '../types/report-rows.types';

export const reportRowsQueryKey = (slice: ReportSlice, query: ReportRowsQuery) =>
  ['reports', 'rows', slice, query.period, query.from ?? null, query.to ?? null, query.branchId ?? null, query.page ?? null, query.pageSize ?? null] as const;

export function useReportRows(slice: ReportSlice, query: ReportRowsQuery) {
  const complete = query.period !== 'custom' || Boolean(query.from && query.to && query.from <= query.to);
  const retry = useReportRetry();
  return useQuery({
    retry,
    queryKey: reportRowsQueryKey(slice, query),
    queryFn: () => reportRowsApi.get(slice, query),
    enabled: complete,
    staleTime: 60_000,
    // Another page of the same figures keeps the table on screen; a new filter does not.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey.slice(0, 7).join('|') === reportRowsQueryKey(slice, query).slice(0, 7).join('|') ? previous : undefined,
  });
}

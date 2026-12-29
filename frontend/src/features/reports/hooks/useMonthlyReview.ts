import { useQuery } from '@tanstack/react-query';
import { useReportRetry } from './useReportRetry';
import { monthlyReviewApi } from '../api/monthly-review.api';
import type { MonthlyReviewQuery } from '../types/monthly-review.types';

export const monthlyReviewQueryKey = (query: MonthlyReviewQuery) =>
  ['reports', 'monthly-review', query.period, query.from ?? null, query.to ?? null, ...(query.branchId ? [query.branchId] : []), ...(query.breakdown ? ['totals'] : [])] as const;

export function useMonthlyReview(query: MonthlyReviewQuery, enabled = true) {
  const completeCustomRange = query.period !== 'custom' || Boolean(query.from && query.to && query.from <= query.to);
  const retry = useReportRetry();
  return useQuery({
    retry,
    queryKey: monthlyReviewQueryKey(query),
    queryFn: () => monthlyReviewApi.get(query),
    enabled: enabled && completeCustomRange,
    staleTime: 60_000,
  });
}

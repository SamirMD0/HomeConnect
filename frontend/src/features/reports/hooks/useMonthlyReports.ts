import { useQuery } from '@tanstack/react-query';
import { useReportRetry } from './useReportRetry';
import { monthlyReportsApi } from '../api/monthly-reports.api';
import {
  MonthlyDebtReportFilters,
  MonthlyFinancialActivityFilters,
} from '../types/monthly-reports.types';
import { normalizeActivityFilters, normalizeMonthlyDebtFilters } from '../utils/report-query';

export const monthlyDebtReportQueryKey = (filters: MonthlyDebtReportFilters) =>
  ['reports', 'monthly-debts', normalizeMonthlyDebtFilters(filters)] as const;

export const monthlyActivityReportQueryKey = (filters: MonthlyFinancialActivityFilters) =>
  ['reports', 'monthly-financial-activity', normalizeActivityFilters(filters)] as const;

export const monthlyReportsQueryKeyPrefix = ['reports'] as const;

export function useMonthlyDebtReport(filters: MonthlyDebtReportFilters, enabled = true) {
  const normalized = normalizeMonthlyDebtFilters(filters);

  const retry = useReportRetry();
  return useQuery({
    retry,
    queryKey: monthlyDebtReportQueryKey(normalized),
    queryFn: () => monthlyReportsApi.getMonthlyDebtReport(normalized),
    enabled,
    placeholderData: (previousData) => previousData,
  });
}

export function useMonthlyFinancialActivity(filters: MonthlyFinancialActivityFilters, enabled = true) {
  const normalized = normalizeActivityFilters(filters);

  const retry = useReportRetry();
  return useQuery({
    retry,
    queryKey: monthlyActivityReportQueryKey(normalized),
    queryFn: () => monthlyReportsApi.getMonthlyFinancialActivity(normalized),
    enabled,
    placeholderData: (previousData) => previousData,
  });
}

import { api } from '../../../services/api';
import { branchRead } from './branch-read';
import {
  MonthlyDebtReportData,
  MonthlyDebtReportFilters,
  MonthlyDebtReportResponse,
  MonthlyFinancialActivityData,
  MonthlyFinancialActivityFilters,
  MonthlyFinancialActivityResponse,
} from '../types/monthly-reports.types';
import { buildActivityParams, buildMonthlyDebtParams } from '../utils/report-query';

export const monthlyReportsApi = {
  getMonthlyDebtReport: async (
    filters: MonthlyDebtReportFilters
  ): Promise<MonthlyDebtReportData> => {
    const response = await api.get<MonthlyDebtReportResponse>('/reports/monthly-debts', branchRead(filters.branchId, {
      params: buildMonthlyDebtParams(filters),
    }));
    return response.data.data;
  },

  getMonthlyFinancialActivity: async (
    filters: MonthlyFinancialActivityFilters
  ): Promise<MonthlyFinancialActivityData> => {
    const response = await api.get<MonthlyFinancialActivityResponse>(
      '/reports/monthly-financial-activity',
      branchRead(filters.branchId, { params: buildActivityParams(filters) })
    );
    return response.data.data;
  },

  exportMonthlyDebtCsv: async (filters: MonthlyDebtReportFilters): Promise<Blob> => {
    const response = await api.get<Blob>('/reports/monthly-debts/export.csv', branchRead(filters.branchId, {
      params: buildMonthlyDebtParams({ ...filters, page: 1, limit: 10000 }),
      responseType: 'blob' as const,
    }));
    return response.data;
  },

  exportMonthlyActivityCsv: async (filters: MonthlyFinancialActivityFilters): Promise<Blob> => {
    const response = await api.get<Blob>('/reports/monthly-financial-activity/export.csv', branchRead(filters.branchId, {
      params: buildActivityParams({ ...filters, page: 1, limit: 10000 }),
      responseType: 'blob' as const,
    }));
    return response.data;
  },
};

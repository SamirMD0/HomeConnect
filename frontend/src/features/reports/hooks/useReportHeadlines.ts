import { useQuery } from '@tanstack/react-query';
import { api } from '../../../services/api';

/** This month's few figures beside the report names; the full review is never loaded for them. */
export interface ReportHeadlines {
  sales: { orderCount: number; totalAmount: string; netSalesAmount?: string; unpaidAmount: string };
  customers: { newCustomers: number; paidCount: number; didNotPayCount: number; movement: { closing: string; collected: string } };
  suppliers: { movement: { closing: string } };
}

export function useReportHeadlines(enabled = true) {
  return useQuery({
    queryKey: ['reports', 'headlines'],
    queryFn: async () => (await api.get<{ success: true; data: ReportHeadlines }>('/reports/headlines')).data.data,
    enabled,
    staleTime: 60_000,
  });
}

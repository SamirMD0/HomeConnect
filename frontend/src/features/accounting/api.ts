import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';

type Params = Record<string, string | number | boolean | undefined>;
const clean = (params?: Params) =>
  params ? Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined && value !== '')) : undefined;

export async function accountingGet<T>(path: string, params?: Params): Promise<T> {
  return (await api.get<{ data: T }>(`/accounting/${path}`, { params: clean(params) })).data.data;
}
export async function accountingWrite<T = unknown>(path: string, body?: unknown, method: 'post' | 'patch' = 'post'): Promise<T> {
  return (await api.request<{ data: T }>({ url: `/accounting/${path}`, method, data: body })).data.data;
}

/** The journal an earlier, unanswered try already posted, when the server names it. */
export function postedEarlier(error: unknown): { id: string; number: string } | null {
  const details = (error as { response?: { data?: { error?: { details?: { posted?: { id: string; number: string } } } } } } | null)?.response?.data?.error?.details;
  return details?.posted ?? null;
}

/** Why the books would refuse a date, known before saving. Empty while it is not known; the server still checks. */
export function useDateProblem() {
  const periods = useAccountingQuery<{ startDate: string; openingPosted: boolean; periods: Array<{ from: string; to: string; status: 'OPEN' | 'CLOSED' }> }>('periods');
  const problem = (date: string) => {
    const data = periods.data;
    if (!data || !date) return '';
    if (!data.openingPosted) return 'Post the opening entry first (Setup). / رحّل القيد الافتتاحي أولًا (الإعداد).';
    if (date < data.startDate) return 'This date is before the books start. / هذا التاريخ يسبق بداية الدفاتر.';
    return data.periods.some(month => month.status === 'CLOSED' && month.from <= date && date <= month.to)
      ? 'This month is closed. Choose a date in an open month. / هذا الشهر مقفل. اختر تاريخًا في شهر مفتوح.' : '';
  };
  return { problem, failed: periods.isError && !periods.data, retry: () => void periods.refetch() };
}

/** Accounting is read only by admins; the query never runs for anyone else. */
export function useAccountingQuery<T>(path: string, params?: Params, enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['accounting', user?.id, path, clean(params)],
    queryFn: () => accountingGet<T>(path, params),
    enabled: user?.role === 'ADMIN' && enabled,
    retry: false,
  });
}
export function useAccountingMutation<T = unknown>() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { path: string; body?: unknown; method?: 'post' | 'patch' }) => accountingWrite<T>(input.path, input.body, input.method),
    // A refusal usually means the figures moved, so they are read again either way.
    onSettled: () => client.invalidateQueries({ queryKey: ['accounting'] }),
  });
}

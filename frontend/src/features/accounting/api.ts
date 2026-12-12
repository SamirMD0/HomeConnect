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
    onSuccess: () => client.invalidateQueries({ queryKey: ['accounting'] }),
  });
}

export function accountingErrorText(error: unknown): string {
  const response = (error as { response?: { status?: number; data?: { message?: string; error?: { message?: string } } } })?.response;
  if (!response) return 'The request failed. Check the connection and try again. / فشل الطلب. تحقّق من الاتصال وحاول مجددًا.';
  if (response.status === 403) return 'Only an admin can use accounting. / المحاسبة للمسؤول فقط.';
  return response.data?.error?.message ?? response.data?.message ?? 'Something went wrong. Try again. / حدث خطأ. حاول مجددًا.';
}

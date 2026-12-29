import { api } from '../../services/api';
export async function treasuryGet<T>(
  path: string,
  params?: Record<string, string | number | boolean | undefined>
): Promise<T> {
  return (await api.get<{ data: T }>(`/treasury/${path}`, { params })).data.data;
}
export async function treasuryWrite<T = unknown>(
  path: string,
  body?: unknown,
  method: 'post' | 'patch' | 'delete' = 'post'
): Promise<T> {
  return (await api.request<{ data: T }>({ url: path.startsWith('/') ? path : `/treasury/${path}`, method, data: body })).data
    .data;
}

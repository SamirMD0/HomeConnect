import { authedHeaders, requestJson, type AuthedClient } from './hc-client';
export function lookupParams(values: object = {}): string {
  return new URLSearchParams(
    Object.entries(values).flatMap(([key, value]) =>
      value === undefined || value === null || value === ''
        ? []
        : [[key, Array.isArray(value) ? value.join(',') : String(value)]]
    )
  ).toString();
}
/**
 * How many rows a list endpoint has for these filters: the PC's own
 * `meta.pagination.totalItems` from a one-row page. Shop Wi-Fi only (the cloud
 * copy has no list totals); throws when the PC sends no total.
 */
export async function lookupCount(client: AuthedClient, path: string, params: object = {}): Promise<number> {
  const query = lookupParams({ ...params, page: 1, pageSize: 1 });
  const body = await requestJson<{ meta?: { pagination?: { totalItems?: number; total?: number } } }>(
    `${client.baseUrl}/api/v1${path}?${query}`,
    { method: 'GET', headers: authedHeaders(client) },
    false,
    undefined,
    true
  );
  const total = body?.meta?.pagination?.totalItems ?? body?.meta?.pagination?.total;
  if (typeof total !== 'number') throw new Error('The PC sent no list total.');
  return total;
}

/** GET only, retaining Phase 1 auth, foreground refresh, and branch headers. */
export function lookupGet<T>(client: AuthedClient, path: string, params?: object): Promise<T> {
  const query = lookupParams(params);
  return requestJson<T>(`${client.baseUrl}/api/v1${path}${query ? `?${query}` : ''}`, {
    method: 'GET',
    headers: authedHeaders(client),
  });
}

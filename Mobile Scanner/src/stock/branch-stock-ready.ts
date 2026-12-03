import { STOCK_SYNC_MESSAGE } from '@shared/branch-stock-projection';
import { requestJson, type AuthedClient } from '../api/hc-client';

export async function requirePcBranchStock(client: AuthedClient, headers: Record<string, string>) {
  const reply = await requestJson<{ capabilities?: { branchStock?: boolean } }>(`${client.baseUrl}/api/v1/system/client-compat`, { headers }).catch(() => null);
  if (reply?.capabilities?.branchStock !== true) throw new Error(STOCK_SYNC_MESSAGE);
}

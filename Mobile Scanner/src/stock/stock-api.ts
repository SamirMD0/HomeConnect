import type { ProductRead } from '@shared/lookup-contracts';
import {
  authedHeaders,
  HcApiError,
  requestJson,
  type AuthedClient,
} from '../api/hc-client';
import { scanLookup } from '../api/products-api';
import { getInventory, getProduct } from '../api/catalog-api';
import { lookupGet } from '../api/lookup-http';
import { isAccountPasswordMessage, type MovementPayload, type ReceivingPayload } from './stock-logic';
import { requirePcBranchStock } from './branch-stock-ready';

/** Same routes as the desktop inventory and receiving pages. */

export interface MovementResult {
  changed: boolean;
  message?: string;
  product: { id: string; stockQuantity: number };
  movement: { id: string; quantityBefore: number; quantityAfter: number } | null;
}

export interface ReceivingResult {
  id: string;
  referenceNumber: string | null;
  receivedOn: string;
}

export const OLD_PC_MESSAGE = 'Update Home Connect on the PC first. This PC version still asks for a password.';

export async function postMovement(client: AuthedClient, productId: string, payload: MovementPayload, branchId?: string) {
  const headers = { ...authedHeaders(client), ...(branchId ? { 'X-Branch-Scope': branchId } : {}) };
  await requirePcBranchStock(client, headers);
  try {
    payload.idempotencyKey ??= (await import('expo-crypto')).randomUUID();
    return await requestJson<MovementResult>(
      `${client.baseUrl}/api/v1/products/${encodeURIComponent(productId)}/stock-movements`,
      { method: 'POST', headers, body: JSON.stringify(payload) }
    );
  } catch (error) {
    if (error instanceof HcApiError && error.status === 400 && isAccountPasswordMessage(error.message))
      throw new HcApiError(OLD_PC_MESSAGE, 'VALIDATION', 400, 'OLD_PC');
    throw error;
  }
}

export async function createReceiving(client: AuthedClient, payload: ReceivingPayload) {
  const headers = authedHeaders(client);
  await requirePcBranchStock(client, headers);
  return requestJson<ReceivingResult>(`${client.baseUrl}/api/v1/inventory/receivings`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

export const receivingDuplicateCheck = (
  client: AuthedClient,
  supplierId: string,
  referenceNumber: string
) =>
  lookupGet<{ duplicate: boolean; match: ReceivingResult | null }>(
    client,
    '/inventory/receivings/duplicate-check',
    { supplierId, referenceNumber }
  );

/** Current selected-branch stock, read fresh before any stock change. */
export async function currentStock(client: AuthedClient, productId: string): Promise<number> {
  return (await getInventory(client, productId)).product.stockQuantity;
}

/** Barcode/SKU → the full product the stock screens need. */
export async function productForCode(client: AuthedClient, code: string): Promise<ProductRead> {
  const result = await scanLookup(client, code);
  if (!result.product) throw new Error(`No product matches "${code}".`);
  if (!result.product.isActive) throw new Error(`${result.product.name} is archived.`);
  return getProduct(client, result.product.id);
}

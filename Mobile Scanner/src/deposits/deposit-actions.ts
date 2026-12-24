import type { AuthedClient } from '../api/hc-client';
import { postToPc } from '../api/sales-write-api';
import { localDate } from '../lookup/filters';
import type { OutboxRow } from '../offline/outbox';
import { enqueueCloudAction } from '../offline/outbox-runtime';

export type DepositActionType = 'deposit.create' | 'deposit.use' | 'deposit.release' | 'deposit.cancel' | 'deposit.cancel_old';
export interface DepositAction { type: DepositActionType; key: string; payload: object; summary: string; branchId: string }

/** The same routes and bodies the PC's worker uses for a queued action. */
function pcRequest({ type, key: requestId, payload }: DepositAction): { path: string; body: object } {
  const { customerId, depositId, prepaidId, ...body } = payload as Record<string, unknown>;
  const deposit = `/treasury/deposits/${depositId}`;
  switch (type) {
    case 'deposit.create': return { path: `/treasury/customers/${customerId}/advances`, body: { businessDate: localDate(), ...body, requestId } };
    case 'deposit.use': return { path: `${deposit}/use`, body: { ...body, requestId } };
    case 'deposit.release': return { path: `${deposit}/release`, body: {} };
    case 'deposit.cancel': return { path: `${deposit}/cancel`, body: { ...body, requestId } };
    case 'deposit.cancel_old': return { path: `/treasury/deposits/old/${prepaidId}/cancel`, body: { ...body, requestId } };
  }
}

/** Away: saved on the phone and sent when it can. On the shop Wi-Fi: saved on the PC now (null). `key` stops a second save of one form. */
export async function saveDeposit(input: DepositAction, session: { cloud: boolean; client: AuthedClient }): Promise<OutboxRow | null> {
  if (session.cloud)
    return enqueueCloudAction({ type: input.type, submissionKey: input.key, payload: { ...input.payload }, summary: input.summary, branchId: input.branchId });
  const { path, body } = pcRequest(input);
  await postToPc({ ...session.client, branchId: input.branchId }, path, body);
  return null;
}

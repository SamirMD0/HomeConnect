import { phoneDigits } from '@shared/search-fold';
import type { CustomerRead } from '@shared/lookup-contracts';
import { listCustomers } from '../api/customers-api';
import { createCustomer, type SalesWriteClient } from '../api/sales-write-api';
import { enqueueCloudAction, listOwnOutbox } from '../offline/outbox-runtime';
import { MIN_PHONE_DIGITS, phoneMatch, queuedMatch, quickCustomerPayload, type CustomerPick, type QuickCustomerForm } from './quick-customer';

export interface QuickCustomerContext { cloud: boolean; client: SalesWriteClient }

/**
 * Who already has this number in the selected branch: a customer the phone can see
 * (synced records away from the shop, the PC on its Wi-Fi), or one queued on this phone.
 */
export async function findByPhone(context: QuickCustomerContext, phone: string): Promise<CustomerPick | null> {
  const digits = phoneDigits(phone);
  if (digits.length < MIN_PHONE_DIGITS) return null;
  const page = await listCustomers(context.client, digits, 1);
  const found = phoneMatch(phone, page.items as CustomerRead[], context.client.branchId);
  if (found) return { kind: 'existing', customerId: found.id, customerName: found.name, matched: true };
  return context.cloud ? queuedMatch(phone, await listOwnOutbox(), context.client.branchId) : null;
}

/**
 * Save the quick add. The same number is the same customer: a match is picked, never
 * duplicated. Away from the shop a customer.create action is queued and the repair or
 * sale names it (the PC applies the customer first); on the shop Wi-Fi the PC creates
 * or matches it at once.
 */
export async function saveQuickCustomer(context: QuickCustomerContext, form: QuickCustomerForm, submissionKey: string): Promise<CustomerPick> {
  const payload = quickCustomerPayload(form);
  if (!context.cloud) {
    const customer = await createCustomer(context.client, { ...payload, matchPhone: true });
    return { kind: 'existing', customerId: customer.id, customerName: customer.name, matched: customer.matched === true };
  }
  const known = await findByPhone(context, payload.phone);
  if (known) return known;
  const row = await enqueueCloudAction({ type: 'customer.create', submissionKey, branchId: context.client.branchId, payload: { ...payload },
    summary: `New customer · ${payload.name}` });
  return { kind: 'queued', customerActionId: row.id, customerName: payload.name, phone: payload.phone };
}

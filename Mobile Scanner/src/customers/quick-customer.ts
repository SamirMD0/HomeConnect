/**
 * Quick add of a customer from New repair and New sale, as plain data.
 *
 * Owner rule (2026-12-17): any staff member may add a customer, and the same
 * phone number is the same customer. Numbers match on their digits only, as the
 * PC does (hc_phone_normalize, shared/search-fold phoneDigits), within the
 * phone's selected branch. The PC applies the same rule again when the action
 * reaches it, so two phones that add one number offline still get one customer.
 */
// Relative, not @shared: the backend's cloud e2e loads the outbox, which loads this file.
import { phoneDigits } from '../../../shared/search-fold';
import type { OutboxRow } from '../offline/outbox';

export interface QuickCustomerForm { name: string; phone: string; address: string; notes: string }
export const emptyQuickCustomer = (): QuickCustomerForm => ({ name: '', phone: '', address: '', notes: '' });
/** The PC's create rules (customers.validator) and the digits it needs to match a number. */
export const MIN_PHONE_DIGITS = 5;

export interface QuickCustomerPayload { name: string; phone: string; address?: string; notes?: string }
/** The customer.create payload (also the LAN body, with matchPhone). Throws the first problem. */
export function quickCustomerPayload(form: QuickCustomerForm): QuickCustomerPayload {
  const name = form.name.trim(), phone = form.phone.trim(), address = form.address.trim(), notes = form.notes.trim();
  if (name.length < 2 || name.length > 100) throw new Error('Enter the customer name (2–100 characters).');
  if (/<[^>]*>/.test(name) || /<[^>]*>/.test(address) || /<[^>]*>/.test(notes)) throw new Error('Remove the < and > signs.');
  if (phone.length < 5 || phone.length > 20) throw new Error('Enter the phone number (5–20 characters).');
  if (phoneDigits(phone).length < MIN_PHONE_DIGITS) throw new Error(`The phone number needs at least ${MIN_PHONE_DIGITS} digits.`);
  if (address.length > 255) throw new Error('The address is too long.');
  if (notes.length > 1000) throw new Error('The notes are too long.');
  return { name, phone, ...(address ? { address } : {}), ...(notes ? { notes } : {}) };
}

/** Who a repair or sale is for: a customer the PC has, or one queued on this phone. */
export type CustomerPick =
  | { kind: 'existing'; customerId: string; customerName: string; matched?: boolean }
  | { kind: 'queued'; customerActionId: string; customerName: string; phone: string; reused?: boolean };

export interface CustomerCandidate { id: string; name: string; phone: string | null; branchId?: string | null; isActive?: boolean }
/**
 * The customer of this branch with the same phone digits. With older duplicates on the
 * PC, an active one first, then the first listed (the PC answers the oldest).
 */
export function phoneMatch(phone: string, candidates: CustomerCandidate[], branchId: string): CustomerCandidate | null {
  const digits = phoneDigits(phone);
  if (digits.length < MIN_PHONE_DIGITS) return null;
  const same = candidates.filter((customer) => phoneDigits(customer.phone) === digits && (!customer.branchId || customer.branchId === branchId));
  return same.find((customer) => customer.isActive !== false) ?? same[0] ?? null;
}

/**
 * A customer this phone already queued with the same number in this branch, not
 * refused: adding the number again picks that one (one action, one customer).
 * Once the PC applied it, the customer it created or matched is answered instead.
 */
export function queuedMatch(phone: string, rows: Pick<OutboxRow, 'id' | 'type' | 'branch_id' | 'payload' | 'local_status' | 'result' | 'archived'>[],
  branchId: string): CustomerPick | null {
  const digits = phoneDigits(phone);
  if (digits.length < MIN_PHONE_DIGITS) return null;
  for (const row of rows) {
    if (row.type !== 'customer.create' || row.branch_id !== branchId || row.archived || ['refused', 'failed'].includes(row.local_status)) continue;
    let payload: Partial<QuickCustomerPayload>;
    try { payload = JSON.parse(row.payload || '{}'); } catch { continue; }
    if (phoneDigits(payload.phone) !== digits) continue;
    const applied = row.local_status === 'applied' ? appliedCustomer(row.result) : null;
    if (applied) return { kind: 'existing', customerId: applied.id, customerName: applied.name ?? payload.name ?? '', matched: applied.matched };
    return { kind: 'queued', customerActionId: row.id, customerName: payload.name ?? '', phone: payload.phone ?? phone, reused: true };
  }
  return null;
}

/** What the PC answered a customer.create with: the customer, and whether it was an existing one. */
export function appliedCustomer(result: string | null | undefined): { id: string; name?: string; phone?: string; matched: boolean } | null {
  try {
    const value = JSON.parse(result ?? 'null') as { id?: unknown; name?: unknown; phone?: unknown; matched?: unknown } | null;
    if (!value || typeof value.id !== 'string') return null;
    return { id: value.id, ...(typeof value.name === 'string' ? { name: value.name } : {}), ...(typeof value.phone === 'string' ? { phone: value.phone } : {}),
      matched: value.matched === true };
  } catch {
    return null;
  }
}

/** The outbox line for an applied customer.create: which customer it became. */
export function customerAnswerText(result: string | null | undefined): string | null {
  const customer = appliedCustomer(result);
  if (!customer) return null;
  return customer.matched ? `Already a customer: ${customer.name ?? 'the existing customer'} was used` : 'Customer added on the PC';
}

/** The customer fields of a repair or sale payload: the PC's customer, or the queued action it waits for. */
export const customerRef = (pick: Pick<{ customerId?: string | null; customerActionId?: string | null }, 'customerId' | 'customerActionId'>) =>
  pick.customerActionId && !pick.customerId ? { customerActionId: pick.customerActionId } : pick.customerId ? { customerId: pick.customerId } : {};

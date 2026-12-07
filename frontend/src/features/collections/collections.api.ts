import { api } from '../../services/api';

export const collectionFilters = [
  ['contactToday', 'Contact today'], ['dueSoon', 'Due soon'], ['promised', 'Promised'],
  ['brokePromise', 'Broke a promise'], ['noAnswer', 'No answer'], ['unreachable', 'Unreachable'],
  ['disputed', 'Disputed'], ['reliable', 'Reliable'],
] as const;
export type CollectionFilter = typeof collectionFilters[number][0];
export type Outcome = 'REMINDED' | 'PROMISED' | 'NO_ANSWER' | 'CALL_BACK' | 'DISPUTED' | 'REFUSED';
export const outcomes: Array<[Outcome, string]> = [['REMINDED', 'Reminded'], ['PROMISED', 'Promised'], ['NO_ANSWER', 'No answer'], ['CALL_BACK', 'Call back'], ['DISPUTED', 'Disputed'], ['REFUSED', 'Refused']];
export interface CollectionMetadata {
  followUpLabel?: string;
  followUpReason?: string | null;
  openPromise?: { amount: string; date: string } | null;
  promiseScore?: { kept: number; total: number } | null;
  nextDueAmount?: string;
}
export interface FollowUpPayload {
  customerId: string;
  outcome: Outcome;
  channel: 'CALL' | 'WHATSAPP' | 'IN_PERSON' | 'OTHER';
  note?: string;
  /** When the call happened, if not today (logged late). */
  contactedOn?: string;
  callBackOn?: string;
  promise?: { amount: string; date: string };
}
export interface CollectionDetail extends CollectionMetadata {
  outstanding: string;
  overdueAmount: string;
  nextDueAmount?: string;
  followUps: Array<{ id: string; outcome: Outcome; channel: string; businessDate: string; note: string | null; voidedAt: string | null }>;
  promises: Array<{ id: string; followUpId: string; promisedAmount: string; promisedDate: string; status: string; paidTowardAmount: string }>;
}
const scoped = (branchId?: string) => branchId ? { headers: { 'X-Branch-Scope': branchId } } : {};
export const collectionsApi = {
  async customer(id: string, branchId?: string) { return (await api.get<{ data: CollectionDetail }>(`/collections/customers/${id}`, scoped(branchId))).data.data; },
  async log(payload: FollowUpPayload, branchId?: string) { return (await api.post('/collections/follow-ups', payload, scoped(branchId))).data; },
  async void(id: string, branchId?: string) { return (await api.post(`/collections/follow-ups/${id}/void`, {}, scoped(branchId))).data; },
};
export function defaultCollectionFilter(count: number, selected?: CollectionFilter, decided = false) {
  return selected ?? (!decided && count > 0 ? 'contactToday' : undefined);
}

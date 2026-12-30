import type { ServiceAudit } from '../types/service.types';
import { REQUEST_TYPE_LABELS, ROUTING_LABELS, STATUS_LABELS, WARRANTY_LABELS } from './service-labels';
import { formatBusinessDate, formatMoney } from '../../customer-financial/utils/financial-format';

export const FIELD_LABELS: Record<string, string> = {
  jobNumber: 'Repair number', customerId: 'Customer', productId: 'Product', manualProductName: 'Product name',
  manualProductModel: 'Model', manualProductBrand: 'Brand', manualProductNotes: 'Product notes',
  quantity: 'Quantity', serialNumber: 'Serial number', accessoriesReceived: 'Accessories received', requestType: 'Service type',
  issueDescription: 'Reported problem', requestedPartName: 'Requested part', routingDecision: 'Repair route',
  repairBy: 'Taken by', repairById: 'Taken by', supplierId: 'Supplier',
  companyName: 'Company', warrantyStatus: 'Warranty', warrantyNotes: 'Warranty notes',
  warrantyProvider: 'Warranty provider', warrantyExpiresAt: 'Warranty expiry', estimatedPrice: 'Estimate',
  finalPrice: 'Final charge', priceNotes: 'Price notes', serviceCreatedDate: 'Date received',
  homeVisitScheduledDate: 'Home visit', sentToCompanyDate: 'Date sent to the company',
  receivedFromCompanyDate: 'Date back from the company', returnedToCustomerDate: 'Date returned to customer',
  returnedToCompanyDate: 'Date returned to the company', debitNotePrice: 'Debit note', returnAmount: 'Debit note',
  status: 'Status', notes: 'Notes',
};

/** A value of a job field, said the way the screens say it. */
export function fieldValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  const text = String(value);
  const words: Record<string, Record<string, string>> = {
    status: STATUS_LABELS, warrantyStatus: WARRANTY_LABELS, routingDecision: ROUTING_LABELS, requestType: REQUEST_TYPE_LABELS,
  };
  if (words[field]) return words[field][text] ?? text;
  if (field.endsWith('Id')) return 'Changed';
  if (field.endsWith('Price')) return formatMoney(text);
  if (field.endsWith('Date') || field.endsWith('At')) return formatBusinessDate(text);
  return text;
}

const ACTIONS: Record<string, string> = {
  CREATE: 'Repair created', UPDATE_DETAILS: 'Details changed', CHANGE_STATUS: 'Status changed',
  CHANGE_ROUTING: 'Repair route changed', CHANGE_WARRANTY: 'Warranty changed', CHANGE_PRICE: 'Price changed',
  CHANGE_DATES: 'Dates changed', CANCEL: 'Repair cancelled', REOPEN: 'Repair reopened',
};
export const auditTitle = (action: string) => ACTIONS[action] ?? 'Changed';

/** Only a note somebody typed: the server's own reasons repeat what the entry already says. */
export const auditNote = (entry: ServiceAudit) =>
  entry.action === 'CHANGE_STATUS' || /^(Service job |Status changed from|No reason given)/.test(entry.reason ?? '') ? '' : entry.reason;

/** The server's refusal, with field names and status codes put into words. */
export function plainReason(error: unknown): string | null {
  const response = (error as { response?: { status?: number; data?: { error?: { message?: string } } } } | null)?.response;
  const message = response?.data?.error?.message;
  if (!message || (response?.status ?? 500) >= 500) return null;
  return message
    .replace(/^Validation failed:\s*/, '')
    .replace(/\b([a-z]+[A-Z][A-Za-z]*)\b/g, (word) => FIELD_LABELS[word]?.toLowerCase() ?? word)
    .replace(/^./, (first) => first.toUpperCase());
}

/** A refusal keeps its plain words for the shared error box; anything else is passed through. */
export const refusalOrError = (error: unknown) => {
  const code = (error as { response?: { data?: { error?: { code?: string } } } } | null)?.response?.data?.error?.code;
  // The shared box has its own words for "already saved from an earlier try".
  return code === 'IDEMPOTENCY_CONFLICT' ? error : plainReason(error) ?? error;
};

/** An amount the way the server stores it: 25.5 and 25.50 are the same price. */
export const sameMoney = (value: string) => (MONEY.test(value.trim()) ? Number(value.trim()).toFixed(2) : value);

export const todayIso = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

/** What a typed quantity needs: a whole number of units, 1 to 999. */
export const quantityProblem = (value: string) => (/^\d{1,3}$/.test(value.trim()) && Number(value) >= 1 ? '' : 'Enter a whole number from 1 to 999');

export const MONEY = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;

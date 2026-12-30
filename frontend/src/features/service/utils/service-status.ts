import { formatBusinessDate } from '../../customer-financial/utils/financial-format';
import { ServiceJob, ServiceJobStatus } from '../types/service.types';
import { todayIso } from './service-text';
export const FINAL_SERVICE_STATUSES: ServiceJobStatus[] = ['DELIVERED_TO_CUSTOMER','PRODUCT_EXCHANGE','CANCELLED','NOT_REPAIRABLE'];
export function serviceStatusTone(status: ServiceJobStatus) {
  if (status === 'CANCELLED') return 'gray';
  if (status === 'NOT_REPAIRABLE') return 'red';
  if (status === 'DELIVERED_TO_CUSTOMER' || status === 'PRODUCT_EXCHANGE' || status === 'READY_FOR_PICKUP') return 'green';
  if (status === 'SENT_TO_COMPANY' || status === 'COMPANY_HOME_MAINTENANCE' || status === 'WAITING_FOR_PART' || status === 'WAITING_CUSTOMER_APPROVAL' || status === 'RETURNED_TO_COMPANY') return 'amber';
  return 'blue';
}

/** The server's own order of the open statuses: staff may only move forward through it. */
const STEP: Partial<Record<ServiceJobStatus, number>> = {
  RECEIVED: 0, INSPECTION_PENDING: 1, IN_WORKSHOP_REPAIR: 2, SENT_TO_COMPANY: 2, COMPANY_HOME_MAINTENANCE: 2,
  WAITING_FOR_PART: 3, WAITING_CUSTOMER_APPROVAL: 3, RETURNED_TO_COMPANY: 4, READY_FOR_PICKUP: 4,
};

/**
 * The moves the status dialog offers. Admins: any status but the current one and
 * cancelled (it has its own button). Staff: the same step or a later one among
 * the open statuses (the server refuses a step back), plus returned to customer
 * once the job is ready for pickup (the PC's staff hand-back).
 */
export function statusMoveOptions(current: ServiceJobStatus, isAdmin: boolean, all: ServiceJobStatus[]): ServiceJobStatus[] {
  const options = isAdmin
    ? all.filter((value) => value !== 'CANCELLED')
    : [...all.filter((value) => (STEP[value] ?? -1) >= (STEP[current] ?? 0)), ...(current === 'READY_FOR_PICKUP' ? (['DELIVERED_TO_CUSTOMER'] as ServiceJobStatus[]) : [])];
  return options.filter((value) => value !== current && (isAdmin || value !== 'RETURNED_TO_COMPANY'));
}

/** The device is with the supplier or their service centre. */
export const atServiceCentre = (status: ServiceJobStatus) => status === 'SENT_TO_COMPANY' || status === 'COMPANY_HOME_MAINTENANCE';

export const DATE_FIELD_LABELS = {
  sentToCompanyDate: 'Date sent to the company',
  receivedFromCompanyDate: 'Date back from the company',
  returnedToCustomerDate: 'Date returned to customer',
  returnedToCompanyDate: 'Date returned to the company',
} as const;
export type DateField = keyof typeof DATE_FIELD_LABELS;

export function dateFieldFor(from: ServiceJobStatus, to: ServiceJobStatus): DateField | null {
  if (to === 'SENT_TO_COMPANY') return 'sentToCompanyDate';
  if (to === 'RETURNED_TO_COMPANY') return 'returnedToCompanyDate';
  if (to === 'DELIVERED_TO_CUSTOMER' || to === 'PRODUCT_EXCHANGE') return 'returnedToCustomerDate';
  return from === 'SENT_TO_COMPANY' && (to === 'READY_FOR_PICKUP' || to === 'IN_WORKSHOP_REPAIR') ? 'receivedFromCompanyDate' : null;
}

/** The day that goes with a status: when the product was sent, returned or received. */
export function statusDay(job: ServiceJob): [label: string, day: string] {
  const [label, day] = job.status === 'SENT_TO_COMPANY' ? ['Sent', job.sentToCompanyDate]
    : job.status === 'RETURNED_TO_COMPANY' ? ['Returned', job.returnedToCompanyDate]
      : job.status === 'DELIVERED_TO_CUSTOMER' || job.status === 'PRODUCT_EXCHANGE' ? ['Returned', job.returnedToCustomerDate] : ['Received', job.serviceCreatedDate];
  return day ? [label as string, formatBusinessDate(day)] : ['Received', formatBusinessDate(job.serviceCreatedDate)];
}

/** The server's date rules, said beside the field before anything is sent. */
export function dateProblem(job: ServiceJob, field: DateField, date: string): string {
  if (!date) return 'Choose the date';
  if (date > todayIso()) return 'The date cannot be in the future';
  // A new sending starts over: only the day the job came in counts before it.
  const before = [job.serviceCreatedDate, job.sentToCompanyDate, job.receivedFromCompanyDate];
  const earliest = before.slice(0, { sentToCompanyDate: 1, receivedFromCompanyDate: 2, returnedToCustomerDate: 3, returnedToCompanyDate: 3 }[field])
    .filter((value): value is string => Boolean(value)).sort().pop();
  return earliest && date < earliest ? `The date cannot be before ${formatBusinessDate(earliest)}` : '';
}

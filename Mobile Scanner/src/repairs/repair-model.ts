/**
 * Repairs and warranty (M3) on the phone, as plain data so it can be tested.
 * Every job, status, date and price is the PC's own. The status moves offered
 * here copy the PC's rules (backend/src/features/service/domain/service-status.ts
 * and the role checks in service-jobs.service.ts) only so an illegal move is
 * never offered; the PC checks every action again.
 */
import { cleanAmount } from '../funds/funds-model';
import { customerRef } from '../customers/quick-customer';

export type JobStatus =
  | 'RECEIVED' | 'INSPECTION_PENDING' | 'IN_WORKSHOP_REPAIR' | 'SENT_TO_COMPANY' | 'COMPANY_HOME_MAINTENANCE'
  | 'WAITING_FOR_PART' | 'WAITING_CUSTOMER_APPROVAL' | 'READY_FOR_PICKUP'
  | 'DELIVERED_TO_CUSTOMER' | 'PRODUCT_EXCHANGE' | 'CANCELLED' | 'NOT_REPAIRABLE';
export type RequestType = 'ON_CALL' | 'WORKSHOP_DROP_OFF' | 'PART_REPLACEMENT';
export type WarrantyStatus = 'UNDER_WARRANTY' | 'NO_WARRANTY' | 'UNKNOWN';
export type PhotoStage = 'intake' | 'delivery';

/** `service_job` record from the PC (every role in the job's branch). */
export interface ServiceJobRecord {
  id: string; branchId: string; jobNumber: string;
  customer: { id: string; name: string; phone: string | null };
  product: { id: string; name: string; model: string | null; brand: string | null; barcode: string | null } | null;
  manualProduct: { name: string; model: string | null; brand: string | null } | null;
  serialNumber: string | null; issueDescription: string; accessoriesReceived: string | null;
  requestType: RequestType; requestedPartName: string | null; routingDecision: string | null; companyName: string | null;
  status: JobStatus; warrantyStatus: WarrantyStatus; warrantyProvider: string | null; warrantyExpiresAt: string | null;
  /** What the customer is asked to pay (shown to every role on the PC; only admins change it). */
  estimatedPrice: string | null; finalPrice: string | null; currency: 'USD' | 'LBP';
  notes: string | null; serviceCreatedDate: string; homeVisitScheduledDate: string | null;
  sentToCompanyDate: string | null; receivedFromCompanyDate: string | null; returnedToCustomerDate: string | null;
  createdByName: string; createdAt: string; updatedAt: string; closedAt: string | null; cancelledReason: string | null;
  photos: { intake: number; delivery: number };
  lastChange: { status: JobStatus; at: string; byName: string } | null;
}

/** The PC's own labels (frontend service-labels.ts). */
export const STATUS_LABELS: Record<JobStatus, string> = {
  RECEIVED: 'Received', INSPECTION_PENDING: 'Awaiting inspection', IN_WORKSHOP_REPAIR: 'Repairing in our workshop',
  SENT_TO_COMPANY: 'Sent to service centre', COMPANY_HOME_MAINTENANCE: 'Service centre home visit', WAITING_FOR_PART: 'Waiting for part',
  WAITING_CUSTOMER_APPROVAL: 'Waiting for customer approval', READY_FOR_PICKUP: 'Ready for pickup', DELIVERED_TO_CUSTOMER: 'Returned to customer',
  PRODUCT_EXCHANGE: 'Replaced with new unit', CANCELLED: 'Cancelled', NOT_REPAIRABLE: 'Not repairable',
};
export const REQUEST_TYPE_LABELS: Record<RequestType, string> = { ON_CALL: 'Home visit', WORKSHOP_DROP_OFF: 'Dropped off at shop', PART_REPLACEMENT: 'Part replacement' };
export const WARRANTY_LABELS: Record<WarrantyStatus, string> = { UNDER_WARRANTY: 'Under warranty', NO_WARRANTY: 'Out of warranty (paid repair)', UNKNOWN: 'Warranty not checked' };

export const OPEN_STATUSES: JobStatus[] = ['RECEIVED', 'INSPECTION_PENDING', 'IN_WORKSHOP_REPAIR', 'SENT_TO_COMPANY', 'COMPANY_HOME_MAINTENANCE',
  'WAITING_FOR_PART', 'WAITING_CUSTOMER_APPROVAL', 'READY_FOR_PICKUP'];
export const FINAL_STATUSES: JobStatus[] = ['DELIVERED_TO_CUSTOMER', 'PRODUCT_EXCHANGE', 'CANCELLED', 'NOT_REPAIRABLE'];
export const isFinal = (status: JobStatus) => FINAL_STATUSES.includes(status);
/** The PC's STATUS_RANK: staff may move a job only forward (same rank allowed), never to a final status. */
const RANK: Record<JobStatus, number> = {
  RECEIVED: 0, INSPECTION_PENDING: 1, IN_WORKSHOP_REPAIR: 2, SENT_TO_COMPANY: 2, COMPANY_HOME_MAINTENANCE: 2,
  WAITING_FOR_PART: 3, WAITING_CUSTOMER_APPROVAL: 3, READY_FOR_PICKUP: 4,
  DELIVERED_TO_CUSTOMER: 5, PRODUCT_EXCHANGE: 5, NOT_REPAIRABLE: 5, CANCELLED: 5,
};
export type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger';
/** The PC's status colours (service-status.ts serviceStatusTone). */
export function statusTone(status: JobStatus): Tone {
  if (status === 'CANCELLED' || status === 'NOT_REPAIRABLE') return 'danger';
  if (status === 'DELIVERED_TO_CUSTOMER' || status === 'PRODUCT_EXCHANGE' || status === 'READY_FOR_PICKUP') return 'success';
  if (status === 'SENT_TO_COMPANY' || status === 'COMPANY_HOME_MAINTENANCE' || status === 'WAITING_FOR_PART') return 'warning';
  return 'brand';
}
export const jobStatus = (status: JobStatus) => ({ label: STATUS_LABELS[status] ?? status, tone: statusTone(status) });

/**
 * The status moves this user may make, as the PC allows them:
 * - a final job has none (an admin reopens it instead);
 * - staff move forward only (same or later step), never to a final status,
 *   except handing a job that is ready for pickup back to the customer;
 * - an admin may move to any other status. Cancelling has its own action.
 */
export function allowedMoves(status: JobStatus, role: string): JobStatus[] {
  if (isFinal(status)) return [];
  const all = (Object.keys(STATUS_LABELS) as JobStatus[]).filter((target) => target !== status && target !== 'CANCELLED');
  if (role === 'ADMIN') return all;
  return all.filter((target) => (!isFinal(target) && RANK[target] >= RANK[status])
    || (status === 'READY_FOR_PICKUP' && target === 'DELIVERED_TO_CUSTOMER'));
}
/** Hand back = the "returned to customer" status: any role once the job is ready for pickup, an admin from any open status. */
export const canHandBack = (status: JobStatus, role: string) => allowedMoves(status, role).includes('DELIVERED_TO_CUSTOMER');
export const canCancel = (status: JobStatus, role: string) => role === 'ADMIN' && !isFinal(status);
export const canReopen = (status: JobStatus, role: string) => role === 'ADMIN' && isFinal(status);
/** The PC lets only administrators change the estimate after the job is opened. */
export const canEditEstimate = (role: string) => role === 'ADMIN';

export const deviceName = (job: Pick<ServiceJobRecord, 'product' | 'manualProduct'>) => {
  const device = job.product ?? job.manualProduct;
  return device ? [device.name, device.model].filter(Boolean).join(' ') : 'Device';
};

export type JobFilter = 'open' | 'waiting' | 'ready' | 'closed' | 'all';
export const JOB_FILTERS: { value: JobFilter; label: string; statuses: JobStatus[] | null }[] = [
  { value: 'open', label: 'Open', statuses: OPEN_STATUSES.filter((status) => status !== 'READY_FOR_PICKUP') },
  { value: 'waiting', label: 'Waiting', statuses: ['SENT_TO_COMPANY', 'COMPANY_HOME_MAINTENANCE', 'WAITING_FOR_PART', 'WAITING_CUSTOMER_APPROVAL'] },
  { value: 'ready', label: 'Ready for pickup', statuses: ['READY_FOR_PICKUP'] },
  { value: 'closed', label: 'Closed', statuses: FINAL_STATUSES },
  { value: 'all', label: 'All', statuses: null },
];
const matches = (job: ServiceJobRecord, search: string) => {
  const needle = search.trim().toLowerCase();
  if (!needle) return true;
  return [job.jobNumber, job.customer.name, job.customer.phone, deviceName(job), job.serialNumber, job.issueDescription]
    .some((value) => value?.toLowerCase().includes(needle));
};
/** The list: filtered by status group and search, oldest open job first (closed: newest first). */
export function filterJobs(jobs: ServiceJobRecord[], filter: JobFilter, search = '') {
  const statuses = JOB_FILTERS.find((item) => item.value === filter)?.statuses;
  const shown = jobs.filter((job) => (!statuses || statuses.includes(job.status)) && matches(job, search));
  return filter === 'closed' || filter === 'all'
    ? shown.sort((a, b) => b.serviceCreatedDate.localeCompare(a.serviceCreatedDate) || b.jobNumber.localeCompare(a.jobNumber))
    : shown.sort((a, b) => a.serviceCreatedDate.localeCompare(b.serviceCreatedDate) || a.jobNumber.localeCompare(b.jobNumber));
}
export function jobCounts(jobs: ServiceJobRecord[]) {
  return Object.fromEntries(JOB_FILTERS.map((item) => [item.value, filterJobs(jobs, item.value).length])) as Record<JobFilter, number>;
}

export interface NewJobForm {
  customerId: string; customerName: string;
  /** A customer quick-added on this phone and still queued: the job names that action. */
  customerActionId: string;
  /** A product found by its barcode, or a device typed in. */
  productId: string; productName: string; deviceName: string; deviceModel: string;
  serialNumber: string; issue: string; accessories: string; requestType: RequestType; requestedPart: string;
  warrantyStatus: WarrantyStatus; estimate: string; notes: string;
}
export const emptyJobForm = (): NewJobForm => ({ customerId: '', customerName: '', customerActionId: '', productId: '', productName: '', deviceName: '', deviceModel: '',
  serialNumber: '', issue: '', accessories: '', requestType: 'WORKSHOP_DROP_OFF', requestedPart: '', warrantyStatus: 'UNKNOWN', estimate: '', notes: '' });
export interface CreateJobPayload {
  /** One of the two: the PC's customer, or the queued quick add the PC applies first. */
  customerId?: string; customerActionId?: string; productId?: string; manualProductName?: string; manualProductModel?: string; serialNumber?: string;
  issueDescription: string; accessoriesReceived?: string; requestType: RequestType; requestedPartName?: string;
  warrantyStatus?: WarrantyStatus; estimatedPrice?: string; notes?: string;
}
const optional = (value: string, max: number, label: string) => {
  const clean = value.trim();
  if (clean.length > max) throw new Error(`${label} is too long.`);
  return clean || undefined;
};
/** The service_job.create payload the worker accepts (the PC checks it again). */
export function buildCreateJobPayload(form: NewJobForm): CreateJobPayload {
  if (!form.customerId && !form.customerActionId) throw new Error('Choose the customer.');
  const deviceName = optional(form.deviceName, 200, 'The device name');
  if (!form.productId && !deviceName) throw new Error('Scan the product or name the device.');
  const issue = form.issue.trim();
  if (issue.length < 3) throw new Error('Describe the fault.');
  if (issue.length > 2000) throw new Error('The fault description is too long.');
  const requestedPart = optional(form.requestedPart, 200, 'The part');
  if (form.requestType === 'PART_REPLACEMENT' && !requestedPart) throw new Error('Name the part to replace.');
  // cleanAmount refuses a bad amount with its own message; empty means no estimate.
  const estimate = cleanAmount(form.estimate) ?? undefined;
  const payload: CreateJobPayload = {
    ...customerRef(form),
    ...(form.productId ? { productId: form.productId } : { manualProductName: deviceName, manualProductModel: optional(form.deviceModel, 120, 'The model') }),
    serialNumber: optional(form.serialNumber, 120, 'The serial number'), issueDescription: issue,
    accessoriesReceived: optional(form.accessories, 1000, 'The accessories'), requestType: form.requestType,
    requestedPartName: form.requestType === 'PART_REPLACEMENT' ? requestedPart : undefined,
    warrantyStatus: form.warrantyStatus === 'UNKNOWN' ? undefined : form.warrantyStatus, estimatedPrice: estimate,
    notes: optional(form.notes, 2000, 'The notes'),
  };
  return Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined)) as unknown as CreateJobPayload;
}

/** A photo names its job's create action, or a job the PC already has. */
export type JobPhotoPayload = { jobActionId: string; stage: PhotoStage } | { serviceJobId: string; stage: PhotoStage };
export const jobPhotoPayload = (target: { jobActionId: string } | { serviceJobId: string }, stage: PhotoStage): JobPhotoPayload => ({ ...target, stage });
/** At most this many photos per job from the phone at once (the PC keeps up to 30 per job). */
export const MAX_NEW_PHOTOS = 6;

/** A move: the status the phone saw goes with it, so a job that moved on meanwhile is refused, not moved twice. */
export function statusPayload(job: Pick<ServiceJobRecord, 'id' | 'status'>, target: JobStatus, role: string) {
  if (!allowedMoves(job.status, role).includes(target)) throw new Error('This move is not allowed for this job.');
  return { serviceJobId: job.id, fromStatus: job.status, status: target };
}
export interface JobEdit { notes: string; estimate: string }
/** Only what changed. The estimate is sent only by an admin (the PC refuses it for staff). */
export function updatePayload(job: Pick<ServiceJobRecord, 'id' | 'notes' | 'estimatedPrice'>, edit: JobEdit, role: string) {
  const payload: { serviceJobId: string; notes?: string | null; estimatedPrice?: string | null } = { serviceJobId: job.id };
  const notes = edit.notes.trim();
  if (notes.length > 2000) throw new Error('The notes are too long.');
  if (notes !== (job.notes ?? '')) payload.notes = notes || null;
  if (canEditEstimate(role)) {
    const estimate = cleanAmount(edit.estimate);
    if (Number(estimate ?? NaN) !== Number(job.estimatedPrice ?? NaN) && !(estimate === null && job.estimatedPrice === null)) payload.estimatedPrice = estimate;
  }
  if (Object.keys(payload).length === 1) throw new Error('Nothing changed.');
  return payload;
}
export function cancelPayload(job: Pick<ServiceJobRecord, 'id' | 'status'>, reason: string, role: string) {
  if (!canCancel(job.status, role)) throw new Error('Only an administrator can cancel an open job.');
  const clean = reason.trim();
  if (clean.length > 1000) throw new Error('The reason is too long.');
  return { serviceJobId: job.id, ...(clean ? { reason: clean } : {}) };
}
export function reopenPayload(job: Pick<ServiceJobRecord, 'id' | 'status'>, status: JobStatus, reason: string, role: string) {
  if (!canReopen(job.status, role)) throw new Error('Only an administrator can reopen a closed job.');
  if (!OPEN_STATUSES.includes(status)) throw new Error('Choose the status to reopen it at.');
  const clean = reason.trim();
  return { serviceJobId: job.id, status, ...(clean ? { reason: clean.slice(0, 1000) } : {}) };
}

/** warranty.lookup: a product (scanned) or a serial, and the customer when known. */
export function warrantyPayload(input: { productId?: string; serialNumber?: string; customerId?: string }) {
  const serialNumber = input.serialNumber?.trim();
  if (!input.productId && !serialNumber) throw new Error('Scan the product or enter its serial number.');
  if (serialNumber && serialNumber.length > 120) throw new Error('The serial number is too long.');
  return { ...(input.productId ? { productId: input.productId } : {}), ...(serialNumber ? { serialNumber } : {}),
    ...(input.customerId ? { customerId: input.customerId } : {}) };
}
export interface WarrantyResult {
  productId: string | null; serialNumber: string | null; updatedAt: string;
  jobs: { id: string; jobNumber: string; status: JobStatus; serialNumber: string | null; warrantyStatus: WarrantyStatus; warrantyProvider: string | null;
    warrantyExpiresAt: string | null; serviceCreatedDate: string; customerName: string; device: string | null }[];
  purchases: { orderNumber: string; orderDate: string; quantity: string }[];
}
/**
 * The headline: the PC's latest warranty decision on a job for this device (its
 * own status and expiry), and whether that expiry is past today. Nothing is
 * worked out from purchase dates: the PC never decided a warranty from them.
 */
export function warrantyHeadline(result: WarrantyResult, today: string) {
  const decided = result.jobs.find((job) => job.warrantyStatus !== 'UNKNOWN');
  if (!decided) return { label: 'No warranty decision on the shop PC', tone: 'neutral' as Tone, job: null };
  const expired = decided.warrantyStatus === 'UNDER_WARRANTY' && decided.warrantyExpiresAt !== null && decided.warrantyExpiresAt.slice(0, 10) < today;
  if (expired) return { label: 'Warranty expired', tone: 'danger' as Tone, job: decided };
  return decided.warrantyStatus === 'UNDER_WARRANTY'
    ? { label: 'Under warranty', tone: 'success' as Tone, job: decided }
    : { label: 'Out of warranty', tone: 'warning' as Tone, job: decided };
}

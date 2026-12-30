/**
 * What a repair's new status asks, and what an edit may change, as plain data.
 * The questions, limits and words copy the shop PC's pages (frontend
 * ServiceJobStatusPage and EditServiceJobPage), so a repair is the same job on
 * both. The PC checks every answer again.
 */
import { displayDate } from '../kit/dates';
import { allowedMoves, unitsOf, type JobStatus, type ServiceJobRecord, type WarrantyStatus } from './repair-model';

/** An admin who may take a workshop repair (`repairer` record: a name, nothing else). */
export interface Repairer { id: string; fullName: string }
/** A supplier of the job's branch, as the picker shows it. */
export interface JobSupplier { id: string; name: string; companyName: string | null; phone: string | null }

const AMOUNT = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;
const amountOf = (value: string) => value.trim().replace(/,/g, '');
export const amountProblem = (value: string) => (value.trim() && !AMOUNT.test(amountOf(value)) ? 'Enter an amount such as 25 or 25.50' : '');
export const todayIso = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** The statuses as the PC's page groups them. */
export const STATUS_GROUPS: { title: string; statuses: JobStatus[] }[] = [
  { title: 'Before the repair', statuses: ['RECEIVED', 'INSPECTION_PENDING'] },
  { title: 'Who repairs it', statuses: ['IN_WORKSHOP_REPAIR', 'SENT_TO_COMPANY', 'COMPANY_HOME_MAINTENANCE'] },
  { title: 'Waiting', statuses: ['WAITING_FOR_PART', 'WAITING_CUSTOMER_APPROVAL'] },
  { title: 'Back to the company', statuses: ['RETURNED_TO_COMPANY'] },
  { title: 'Finished', statuses: ['READY_FOR_PICKUP', 'DELIVERED_TO_CUSTOMER', 'PRODUCT_EXCHANGE', 'NOT_REPAIRABLE'] },
];

export const DATE_LABELS = {
  sentToCompanyDate: 'Date sent to the company', receivedFromCompanyDate: 'Date back from the company', returnedToCustomerDate: 'Date returned to customer',
  returnedToCompanyDate: 'Date returned to the company',
} as const;
export type MoveDate = keyof typeof DATE_LABELS;
/** The date a move records, as the PC decides it. */
export function moveDate(from: JobStatus, to: JobStatus): MoveDate | null {
  if (to === 'SENT_TO_COMPANY') return 'sentToCompanyDate';
  if (to === 'RETURNED_TO_COMPANY') return 'returnedToCompanyDate';
  if (to === 'DELIVERED_TO_CUSTOMER' || to === 'PRODUCT_EXCHANGE') return 'returnedToCustomerDate';
  return from === 'SENT_TO_COMPANY' && (to === 'READY_FOR_PICKUP' || to === 'IN_WORKSHOP_REPAIR') ? 'receivedFromCompanyDate' : null;
}
function dateOrder(date: string, earlier: (string | null)[], today: string) {
  if (date > today) return 'The date cannot be in the future';
  const earliest = earlier.filter((value): value is string => Boolean(value)).sort().pop();
  return earliest && date < earliest ? `The date cannot be before ${displayDate(earliest)}` : '';
}

export interface StatusForm {
  target: JobStatus | null; date: string; repairerId: string; warranty: WarrantyStatus;
  supplier: { id: string; name: string } | null; otherName: string; cost: string;
  /** The debit note of a product returned to the company, in USD. */
  credit: string;
}
export const statusForm = (job: ServiceJobRecord, target: JobStatus | null = null, today = todayIso()): StatusForm => ({
  target, date: today, repairerId: job.repairBy?.id ?? '', warranty: job.warrantyStatus, supplier: job.supplier ?? null,
  otherName: job.supplier ? '' : job.companyName ?? '', cost: job.estimatedPrice ?? '', credit: '',
});

/** Which questions the chosen status asks, and which of them this user may answer. */
export function statusQuestions(job: ServiceJobRecord, form: StatusForm, role: string) {
  const target = form.target && allowedMoves(job.status, role).includes(form.target) ? form.target : null;
  const outside = target === 'SENT_TO_COMPANY' || target === 'COMPANY_HOME_MAINTENANCE';
  return {
    target, outside,
    here: target === 'IN_WORKSHOP_REPAIR',
    returning: target === 'RETURNED_TO_COMPANY',
    // A debit note still standing is kept: the PC never writes a second one for the same repair.
    crediting: target === 'RETURNED_TO_COMPANY' && job.returnNote?.status !== 'ACTIVE',
    covered: outside && form.warranty === 'UNDER_WARRANTY',
    paid: outside && form.warranty === 'NO_WARRANTY',
    date: target ? moveDate(job.status, target) : null,
    // Staff answer what is still open; changing an answer already given is an admin's.
    warrantyFixed: role !== 'ADMIN' && job.warrantyStatus !== 'UNKNOWN',
    costFixed: role !== 'ADMIN' && Boolean(job.estimatedPrice),
  };
}
export type StatusProblems = Record<'target' | 'date' | 'repairer' | 'warranty' | 'supplier' | 'cost' | 'credit', string>;
export function statusProblems(job: ServiceJobRecord, form: StatusForm, role: string, today = todayIso()): StatusProblems {
  const ask = statusQuestions(job, form, role);
  // A new sending starts over: only the day the job came in counts before it.
  const earlier = [job.serviceCreatedDate, job.sentToCompanyDate, job.receivedFromCompanyDate]
    .slice(0, ask.date ? { sentToCompanyDate: 1, receivedFromCompanyDate: 2, returnedToCustomerDate: 3, returnedToCompanyDate: 3 }[ask.date] : 0);
  return {
    target: ask.target ? '' : 'Choose the new status',
    date: ask.date ? (form.date ? dateOrder(form.date, earlier, today) : 'Choose the date') : '',
    repairer: ask.here && !form.repairerId ? 'Choose the admin who takes the repair' : '',
    warranty: ask.outside && form.warranty === 'UNKNOWN' ? 'Say whether the repair is under warranty' : '',
    supplier: ask.covered && !form.supplier && !form.otherName.trim() ? 'Choose the supplier who repairs it'
      : ask.crediting && !form.supplier ? 'Choose the supplier the product goes back to' : '',
    cost: ask.paid && !ask.costFixed ? amountProblem(form.cost) : '',
    credit: ask.crediting ? amountProblem(form.credit) || (Number(amountOf(form.credit)) > 0 ? '' : 'Enter the amount the company credits') : '',
  };
}
export interface StatusPayload {
  serviceJobId: string; fromStatus: JobStatus; status: JobStatus; date?: string;
  repairById?: string; supplierId?: string; companyName?: string; warrantyStatus?: WarrantyStatus; estimatedPrice?: string; returnAmount?: string;
}
/**
 * The move with its answers. The status the phone saw goes with it, so a job that
 * moved on meanwhile is refused, not moved twice. Today's date is left out: the PC
 * uses the day the phone recorded the move.
 */
export function statusPayload(job: ServiceJobRecord, form: StatusForm, role: string, today = todayIso()): StatusPayload {
  const problem = Object.values(statusProblems(job, form, role, today)).find(Boolean);
  if (problem) throw new Error(problem);
  const ask = statusQuestions(job, form, role);
  const other = form.otherName.trim();
  return {
    serviceJobId: job.id, fromStatus: job.status, status: ask.target!,
    ...(ask.date && form.date !== today ? { date: form.date } : {}),
    ...(ask.here ? { repairById: form.repairerId } : {}),
    ...(ask.outside ? { warrantyStatus: form.warranty } : {}),
    ...(ask.outside && form.supplier ? { supplierId: form.supplier.id } : ask.outside && other ? { companyName: other } : {}),
    ...(ask.paid && !ask.costFixed && form.cost.trim() ? { estimatedPrice: amountOf(form.cost) } : {}),
    ...(ask.crediting ? { supplierId: form.supplier!.id, returnAmount: amountOf(form.credit) } : {}),
  };
}

export const ROUTING_LABELS: Record<string, string> = {
  WORKSHOP: 'Our workshop', COMPANY: 'The company (manufacturer)', CUSTOMER_DECISION: 'Waiting on customer decision', NOT_REPAIRABLE: 'Not repairable',
};
/** The fields of the PC's edit page, in its order and with its names. */
export const EDIT_LABELS = {
  issueDescription: 'Reported problem', quantity: 'Quantity', serialNumber: 'Serial number', accessoriesReceived: 'Accessories received',
  requestedPartName: 'Requested part', notes: 'Note (optional)', estimatedPrice: 'Estimate', finalPrice: 'Final charge', routingDecision: 'Repair route',
  repairById: 'Taken by', companyName: 'Company', warrantyStatus: 'Warranty', warrantyProvider: 'Warranty provider', warrantyExpiresAt: 'Warranty expiry',
  sentToCompanyDate: 'Sent to the company', receivedFromCompanyDate: 'Back from the company', returnedToCustomerDate: 'Returned to customer',
} as const;
export type EditField = keyof typeof EDIT_LABELS;
export type EditForm = Record<EditField, string>;
/** Staff correct only these; the PC refuses the rest from them. */
const STAFF_FIELDS: EditField[] = ['quantity', 'serialNumber', 'accessoriesReceived', 'requestedPartName', 'notes'];
export const editableFields = (role: string) => (role === 'ADMIN' ? (Object.keys(EDIT_LABELS) as EditField[]) : STAFF_FIELDS);
export const editForm = (job: ServiceJobRecord): EditForm => ({
  issueDescription: job.issueDescription, quantity: String(unitsOf(job)), serialNumber: job.serialNumber ?? '', accessoriesReceived: job.accessoriesReceived ?? '',
  requestedPartName: job.requestedPartName ?? '', notes: job.notes ?? '', estimatedPrice: job.estimatedPrice ?? '', finalPrice: job.finalPrice ?? '',
  routingDecision: job.routingDecision ?? '', repairById: job.repairBy?.id ?? '', companyName: job.companyName ?? '', warrantyStatus: job.warrantyStatus,
  warrantyProvider: job.warrantyProvider ?? '', warrantyExpiresAt: job.warrantyExpiresAt?.slice(0, 10) ?? '', sentToCompanyDate: job.sentToCompanyDate ?? '',
  receivedFromCompanyDate: job.receivedFromCompanyDate ?? '', returnedToCustomerDate: job.returnedToCustomerDate ?? '',
});
const LIMITS: Partial<Record<EditField, number>> = { serialNumber: 120, accessoriesReceived: 1000, requestedPartName: 200, notes: 2000, companyName: 200, warrantyProvider: 200 };
const plain = (field: EditField, value: string) => {
  const clean = value.trim();
  return field.endsWith('Price') && AMOUNT.test(amountOf(clean)) ? Number(amountOf(clean)).toFixed(2) : clean;
};
export const editedFields = (base: EditForm, form: EditForm, role: string) =>
  editableFields(role).filter((field) => plain(field, form[field]) !== plain(field, base[field]));
export function editProblems(job: ServiceJobRecord, form: EditForm, role: string, today = todayIso()): Partial<Record<EditField, string>> {
  const issue = form.issueDescription.trim();
  const after = (value: string, earlier: (string | null)[]) => (value ? dateOrder(value, earlier, today) : '');
  const all: Partial<Record<EditField, string>> = {
    quantity: /^\d{1,3}$/.test(form.quantity.trim()) && Number(form.quantity) >= 1 ? '' : 'Enter a whole number from 1 to 999',
    requestedPartName: job.requestType === 'PART_REPLACEMENT' && !form.requestedPartName.trim() ? 'Enter the part that is needed' : '',
    ...(role === 'ADMIN' ? {
      issueDescription: issue.length < 3 ? 'Describe the problem (at least 3 letters)' : issue.length > 2000 ? 'Keep the problem under 2000 letters' : '',
      estimatedPrice: amountProblem(form.estimatedPrice), finalPrice: amountProblem(form.finalPrice),
      companyName: form.routingDecision === 'COMPANY' && !form.companyName.trim() ? 'Enter the company' : '',
      sentToCompanyDate: after(form.sentToCompanyDate, [job.serviceCreatedDate]),
      receivedFromCompanyDate: after(form.receivedFromCompanyDate, [job.serviceCreatedDate, form.sentToCompanyDate]),
      returnedToCustomerDate: after(form.returnedToCustomerDate, [job.serviceCreatedDate, form.sentToCompanyDate, form.receivedFromCompanyDate]),
    } : {}),
  };
  for (const field of editableFields(role)) {
    const max = LIMITS[field];
    if (max && !all[field] && form[field].trim().length > max) all[field] = `Keep it under ${max} letters`;
  }
  return Object.fromEntries(Object.entries(all).filter(([, problem]) => problem));
}
/**
 * Only what changed, with what this phone saw there (`was`): a field somebody
 * changed on the PC meanwhile is refused by name instead of being overwritten.
 */
export function updatePayload(job: ServiceJobRecord, base: EditForm, form: EditForm, role: string, today = todayIso()) {
  const changed = editedFields(base, form, role);
  if (!changed.length) throw new Error('Nothing changed.');
  const problem = Object.values(editProblems(job, form, role, today))[0];
  if (problem) throw new Error(problem);
  const wire = (words: EditForm) => Object.fromEntries(changed.map((field) =>
    [field, field === 'quantity' ? Number(words.quantity) : plain(field, words[field]) || null]));
  return { serviceJobId: job.id, ...wire(form), was: wire(base) };
}

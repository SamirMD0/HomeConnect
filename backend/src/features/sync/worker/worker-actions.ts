import jwt from 'jsonwebtoken';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../../lib/prisma';
import { requireSecretEnv } from '../../../lib/env';
import { WorkerRelay, CycleExpired } from './relay-client';
import { pcRead,PcReadError } from './pc-read';
import { readReport,reportDefinition,REPORT_LIMIT } from './report-read';
import { getBusinessTimezone, timestampToBusinessDate, todayInBusinessTimezone } from '../../financial/domain/business-date';
import { isTerminalServiceStatus, requiredDateForTransition } from '../../service/domain/service-status';
import type { ServiceJobStatus } from '@prisma/client';
import { approvalReasonWords } from '../../sales/returns/return-policy';
import { notifyAction } from './action-notifications';
import { MONEY_ACTIONS, type CashOwner } from './worker-figures';
import { optionalNote } from '../../../lib/automatic-notes';

export interface ClaimedAction {
  id: string; type: string; userId: string; branchId: string; payload: unknown; attempts: number; hasBlob: boolean;
  /** When the relay received it (claim returns it). */
  receivedAt?: string | Date;
  /** When the phone recorded it. */
  createdAt?: string | Date;
}
type Outcome = { status: 'applied' | 'refused'; result: Prisma.InputJsonObject };
const defaults = {
  fetch: globalThis.fetch,
  user: (id: string) => prisma.user.findUnique({ where: { id } }),
  previous: (id: string) => prisma.syncAppliedAction.findUnique({ where: { actionId: id } }),
  /** The cheque the PC recorded with a customer payment (to attach its photos). */
  /**
   * The cheque a cheque.receive recorded. An advance answers with its paymentId;
   * a debt or plan payment answers with the debt or plan, so its payment is found
   * by the idempotency key the worker sent (the action id).
   */
  chequeFor: (paymentId: string | null, actionId: string) => prisma.cheque.findFirst({
    where: paymentId ? { paymentId } : { payment: { idempotencyKey: actionId } }, select: { id: true, paymentId: true } }),
  remember: (action: ClaimedAction, outcome: Outcome) => prisma.$transaction(async tx => {
    const stored = await tx.syncAppliedAction.upsert({
      where: { actionId: action.id }, create: { actionId: action.id, type: action.type, ...outcome }, update: {},
    });
    // The bell (M8): the phone user hears the outcome, in the same transaction.
    await notifyAction(tx, action, stored.status, stored.result);
    return stored;
  }),
  /** The PC gave up on an action after several tries: tell its user (the phone also shows it failed). */
  failed: (action: ClaimedAction) => notifyAction(prisma, action, 'failed', { reason: 'PC_ERROR' }),
};
export type ActionDependencies = typeof defaults;
const supported = new Set(['customer_payment.create', 'sales_order.create', 'sales_order.new_sale', 'supplier_payment.create', 'supplier_bill.upload','report.request',
  'stock_movement.create', 'stock_receiving.create', 'supplier_purchase.create', 'prepaid.create',
  'supplier_bill.link', 'supplier_bill.delete', 'supplier_bill.replace',
  'treasury_handover.create', 'treasury_handover.confirm', 'treasury_handover.reject', 'expense.create', 'expense.photo',
  'deposit.create', 'deposit.use', 'deposit.release', 'deposit.cancel', 'deposit.cancel_old',
  'cheque.receive', 'cheque.photo', 'cheque.deposit', 'cheque.clear', 'cheque.bounce',
  'service_job.create', 'service_job.status', 'service_job.update', 'service_job.cancel', 'service_job.reopen', 'service_job.photo',
  'warranty.lookup',
  'stock_transfer.create', 'stock_transfer.send', 'stock_transfer.receive', 'stock_transfer.cancel',
  'product.create', 'product.update', 'product.pricing', 'product.image',
  'sales_return.create', 'sales_return.review', 'sales_return.reverse',
  'print_job.create',
  'stock_exception.report', 'stock_exception.status', 'stock_exception.close', 'warehouse.move',
  'customer.create']);
// PC record ids are UUID-shaped but not always RFC 4122 (see relay/inputs.ts).
const id = z.guid();
const object = z.record(z.string(), z.unknown());
// Funds box (M1). The PC's treasury routes keep every rule; these only shape the request.
// The action id is the PC's requestId, so a repeated action never moves money twice.
const money = z.string().trim().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/);
const text = (max: number) => z.string().trim().min(1).max(max);
const handoverCreate = z.object({ fromBoxId: id, toBoxId: id, amount: money, reason: text(1000).optional() }).strict();
const handoverDecision = z.object({ voucherId: id }).strict();
const handoverReject = z.object({ voucherId: id, reason: optionalNote() }).strict();
const expenseCreate = z.object({ categoryId: id, boxId: id, amount: money, currency: z.enum(['USD', 'LBP']), note: optionalNote(),
  payee: text(160).optional(), reference: text(160).optional() }).strict();
/** A follow-up: the receipt photo of an expense queued earlier by its action id. */
const expensePhoto = z.object({ expenseActionId: id }).strict();
// Cheques (M2). A customer cheque goes in through the same routes the desktop
// uses for a cheque payment: a debt or plan payment, or a customer advance.
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const chequeDetails = z.object({ number: text(100), bankName: text(160), partyName: text(160), issueDate: day, dueDate: day, allowDuplicate: z.boolean().optional() }).strict();
const chequeReceive = z.discriminatedUnion('target', [
  z.object({ target: z.enum(['DEBT', 'INSTALLMENT_PLAN']), targetId: id, customerId: id, amount: money, currency: z.enum(['USD', 'LBP']),
    cheque: chequeDetails, note: text(1000).optional() }).strict(),
  z.object({ target: z.literal('ADVANCE'), customerId: id, amount: money, currency: z.enum(['USD', 'LBP']),
    cheque: chequeDetails, note: text(1000).optional(), salesOrderId: id.optional() }).strict(),
]);
// Deposits. customerId names the customer for the bell; only a new deposit's route needs it.
const depositCreate = z.object({ customerId: id, amount: money, currency: z.enum(['USD', 'LBP']), paymentMethod: z.enum(['CASH', 'CARD', 'BANK_TRANSFER', 'OTHER']),
  boxId: id.optional(), salesOrderId: id.optional(), note: text(1000).optional(), businessDate: day.optional() }).strict();
const depositUse = z.object({ customerId: id, depositId: id, salesOrderId: id }).strict();
// `salesOrderId` and `refund` are what the phone showed; the PC refuses when they no longer hold.
const depositRelease = z.object({ customerId: id, depositId: id, salesOrderId: id.optional() }).strict();
const depositCancel = z.object({ customerId: id, depositId: id, boxId: id, refund: money.optional() }).strict();
const depositCancelOld = z.object({ customerId: id, prepaidId: id, boxIds: z.object({ USD: id.optional(), LBP: id.optional() }).strict(), refund: z.object({ USD: money.optional(), LBP: money.optional() }).strict().optional() }).strict();
/** A follow-up: one side's photo of a cheque taken earlier, by the cheque.receive action id. */
const chequePhoto = z.object({ chequeActionId: id, side: z.enum(['front', 'back']) }).strict();
const chequeDeposit = z.object({ chequeId: id, bankBoxId: id }).strict();
const chequeClear = z.object({ chequeId: id }).strict();
const chequeBounce = z.object({ chequeId: id, reason: optionalNote() }).strict();
// Repairs (M3). Every rule (who may move a job where, edit the estimate, cancel or
// reopen) stays in the PC's service routes; these only shape the request.
const OPEN_STATUSES = ['RECEIVED', 'INSPECTION_PENDING', 'IN_WORKSHOP_REPAIR', 'SENT_TO_COMPANY', 'COMPANY_HOME_MAINTENANCE',
  'WAITING_FOR_PART', 'WAITING_CUSTOMER_APPROVAL', 'READY_FOR_PICKUP'] as const;
const optionalText = (max: number) => text(max).optional();
const jobUnits = z.number().int().min(1).max(999);
const serviceJobCreate = z.object({
  /** A customer the PC has, or the phone's quick add queued before this job (see FOLLOW_UPS). */
  customerId: id.optional(), customerActionId: id.optional(), productId: id.optional(), manualProductName: optionalText(200), manualProductModel: optionalText(120), manualProductBrand: optionalText(120),
  manualProductNotes: optionalText(2000), quantity: jobUnits.optional(),
  serialNumber: optionalText(120), issueDescription: z.string().trim().min(3).max(2000), accessoriesReceived: optionalText(1000),
  requestType: z.enum(['ON_CALL', 'WORKSHOP_DROP_OFF', 'PART_REPLACEMENT']), requestedPartName: optionalText(200),
  warrantyStatus: z.enum(['UNDER_WARRANTY', 'NO_WARRANTY', 'UNKNOWN']).optional(), estimatedPrice: money.optional(), notes: optionalText(2000),
  warrantyProvider: optionalText(200), warrantyExpiresAt: day.optional(), homeVisitScheduledDate: day.optional(),
  /** The day it was received; without it, the day the phone recorded the job. */
  serviceCreatedDate: day.optional(),
}).strict().refine((job) => Boolean(job.productId) !== Boolean(job.manualProductName), 'Choose a product or name the device')
  .refine((job) => Boolean(job.customerId) !== Boolean(job.customerActionId), 'Choose the customer');
/** `fromStatus`: the status the phone saw. A job that moved on since is refused, not moved twice. */
const serviceJobStatus = z.object({ serviceJobId: id, fromStatus: z.enum([...OPEN_STATUSES, 'RETURNED_TO_COMPANY']),
  status: z.enum([...OPEN_STATUSES, 'RETURNED_TO_COMPANY', 'DELIVERED_TO_CUSTOMER', 'PRODUCT_EXCHANGE', 'NOT_REPAIRABLE']),
  // The answers of the phone's status page; an older phone sends none. The PC decides which status takes which.
  repairById: id.optional(), supplierId: id.optional(), companyName: optionalText(200), warrantyStatus: z.enum(['UNDER_WARRANTY', 'NO_WARRANTY']).optional(),
  estimatedPrice: money.optional(),
  /** The debit note of a product returned to the company. */
  returnAmount: money.optional(),
  /** The day of the move (sent, back, returned); without it, the day the phone recorded it. */
  date: day.optional() }).strict();
const editText = (max: number) => z.string().trim().max(max).nullable().optional();
const serviceJobEdit = z.object({ notes: editText(2000), estimatedPrice: money.nullable().optional(), serialNumber: editText(120),
  accessoriesReceived: editText(1000), quantity: jobUnits.optional(), requestedPartName: editText(200),
  // The rest is an admin's to change; the PC refuses it from anybody else.
  issueDescription: z.string().trim().min(3).max(2000).optional(), finalPrice: money.nullable().optional(),
  routingDecision: z.enum(['WORKSHOP', 'COMPANY', 'CUSTOMER_DECISION', 'NOT_REPAIRABLE']).nullable().optional(), repairById: id.nullable().optional(),
  companyName: editText(200), warrantyStatus: z.enum(['UNDER_WARRANTY', 'NO_WARRANTY', 'UNKNOWN']).optional(), warrantyProvider: editText(200),
  warrantyExpiresAt: day.nullable().optional(), sentToCompanyDate: day.nullable().optional(), receivedFromCompanyDate: day.nullable().optional(),
  returnedToCustomerDate: day.nullable().optional() }).strict();
type ServiceJobEdit = z.infer<typeof serviceJobEdit>;
/** `was`: what the phone saw in the fields it changes. A field somebody else changed since is refused, not overwritten. */
const serviceJobUpdate = serviceJobEdit.extend({ serviceJobId: id, was: serviceJobEdit.optional() }).strict()
  .refine((input) => Object.keys(input).some((key) => key !== 'serviceJobId' && key !== 'was'), 'Change at least one field');
const serviceJobCancel = z.object({ serviceJobId: id, reason: optionalText(1000) }).strict();
const serviceJobReopen = z.object({ serviceJobId: id, status: z.enum([...OPEN_STATUSES]), reason: optionalText(1000) }).strict();
/** A follow-up: a job photo, naming its job's create action, or a job the PC already has. */
const serviceJobPhoto = z.union([
  z.object({ jobActionId: id, stage: z.enum(['intake', 'delivery']) }).strict(),
  z.object({ serviceJobId: id, stage: z.enum(['intake', 'delivery']) }).strict(),
]);
/** On-demand warranty read: the PC's warranty decisions on earlier jobs, and the customer's purchases of the product. */
const warrantyLookup = z.object({ productId: id.optional(), serialNumber: text(120).optional(), customerId: id.optional() }).strict()
  .refine((input) => Boolean(input.productId || input.serialNumber), 'Scan a product or enter a serial number');
// Stock transfers and products (M4). Branch checks, stock levels, states, barcode
// uniqueness, roles and cost rules stay in the PC's routes; these only shape requests.
const units = z.number().int().min(0).max(100_000);
const transferCreate = z.object({ fromBranchId: id, toBranchId: id, notes: z.string().trim().max(2000).optional(),
  items: z.array(z.object({ productId: id, quantity: units.min(1) }).strict()).min(1).max(100) }).strict();
/** A follow-up ("create and send") names the create action; a draft the PC has is named by id. */
/** B04C1: a phone may name the warehouse a line leaves; older phones send no places. */
const transferPlaces = z.array(z.object({ lineId: id, warehouseId: id }).strict()).max(100).optional();
/** B04C3: "create and send" queued offline has no line ids yet, so it names the places by product. */
const newTransferPlaces = z.array(z.object({ productId: id, warehouseId: id }).strict()).max(100).optional();
const transferSend = z.union([z.object({ transferActionId: id, places: newTransferPlaces }).strict(), z.object({ transferId: id, places: transferPlaces }).strict()]);
const transferReceive = z.object({ transferId: id, shortReason: text(1000).optional(),
  items: z.array(z.object({ lineId: id, receivedQuantity: units, shortQuantity: units, warehouseId: id.optional() }).strict()).min(1).max(100) }).strict();
/** `fromStatus`: what the phone saw. A draft that was sent since is not cancelled on the draft's terms. */
const transferCancel = z.object({ transferId: id, fromStatus: z.enum(['DRAFT', 'SENT']), reason: optionalNote() }).strict();
const productFields = {
  name: text(200), model: text(120), barcode: z.string().trim().min(4).max(64), brand: text(120), categoryId: id,
  price: money, notes: text(2000),
};
const productCreate = z.object({ name: productFields.name, model: productFields.model, barcode: productFields.barcode.optional(),
  brand: productFields.brand.optional(), categoryId: productFields.categoryId.optional(), price: productFields.price.optional(),
  priceCurrency: z.enum(['USD', 'LBP']).optional(), notes: productFields.notes.optional(),
  /** Admins only, as the PC rules: staff products are created untracked. */
  trackStock: z.boolean().optional() }).strict();
const productUpdate = z.object({ productId: id, name: productFields.name.optional(), model: productFields.model.optional(),
  barcode: productFields.barcode.nullable().optional(), brand: productFields.brand.nullable().optional(),
  categoryId: productFields.categoryId.nullable().optional(), price: productFields.price.nullable().optional(),
  discount: productFields.price.nullable().optional(), notes: productFields.notes.nullable().optional() }).strict()
  .refine((input) => Object.keys(input).length > 1, 'Change at least one field');
const productPricing = z.object({ productId: id, costPrice: money, reason: optionalNote() }).strict();
/** A follow-up photo for a product just added, or a new photo for one the PC has. */
const productImage = z.union([z.object({ productActionId: id }).strict(), z.object({ productId: id }).strict()]);
// Returns and approvals (M5). The return window, the accountant limits, who may post
// or only request, the refund box and stock re-entry all stay in the PC's sales-return
// routes; these only shape the request. The PC dates a return today, so no date is sent.
const returnLine = z.object({ salesOrderItemId: id, quantity: z.number().int().min(1).max(999),
  stockDisposition: z.enum(['SELLABLE', 'DAMAGED', 'QUARANTINE']), conditionNote: optionalText(1000), warehouseId: id.optional() }).strict();
const returnCreate = z.object({ salesOrderId: id, items: z.array(returnLine).min(1).max(50),
  refundMethod: z.enum(['NONE', 'CASH_OUT', 'STORE_CREDIT']), reason: optionalNote(),
  returnDeliveryFee: z.boolean().optional(),
  /** Admins only, as the PC rules: take the goods back after the return window. */
  overrideReturnWindow: z.boolean().optional() }).strict();
const returnReview = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve'), requestId: id, reason: optionalNote(),
    overrideReturnWindow: z.boolean().optional(), windowOverrideReason: optionalNote(), refundMethod: z.enum(['NONE', 'CASH_OUT', 'STORE_CREDIT']).optional() }).strict(),
  z.object({ decision: z.literal('reject'), requestId: id, reason: optionalNote() }).strict(),
  /** An accountant's posted return, marked as looked at by an admin. */
  z.object({ decision: z.literal('reviewed'), salesReturnId: id }).strict(),
]);
const returnReverse = z.object({ salesReturnId: id, reason: optionalNote(),
  cashRefundRecovered: z.boolean().optional(), cashRefundNote: optionalNote() }).strict();
// Price cards and labels (M6). The PC renders and prints; this only queues the request on the PC's own
// print queue, with the action id as its repeat key. Who may print, and where, stay the PC's rules.
const printJobCreate = z.object({ kind: z.enum(['PRICING_CARD', 'LABEL']), productIds: z.array(id).min(1).max(100),
  copies: z.number().int().min(1).max(20), templateId: id.optional(), note: z.string().trim().min(1).max(500).optional() }).strict();
// Stock exceptions (M9). Branch access, stock levels, who may move or close an entry, and
// the write-off rules stay in the PC's stock-exception routes; these only shape the request.
// The action id is the PC's repeat key for a report; a status move or close repeated is a no-op.
const exceptionReport = z.object({ productId: id, warehouseId: id.optional(), kind: z.enum(['MISSING', 'NOT_SELLABLE']), quantity: units.min(1),
  reason: optionalNote(), notes: text(2000).optional(), status: z.enum(['WAITING_REPAIR', 'SENT_TO_SUPPLIER']).optional() }).strict();
const exceptionStatus = z.object({ exceptionId: id, status: z.enum(['WAITING_REPAIR', 'SENT_TO_SUPPLIER', 'BACK_TO_STOCK', 'WRITTEN_OFF']),
  note: text(2000).optional() }).strict();
/** A phone closes a Missing entry as found or lost; "it was a sale" needs the PC's sale page. */
const exceptionClose = z.object({ exceptionId: id, reason: z.enum(['FOUND', 'LOST']), note: text(2000).optional() }).strict();
// Customers (quick add from New repair and New sale). The PC's own rule decides: the same phone
// digits in the branch are the same customer, so the PC answers that customer instead of a
// duplicate, also for two phones that queued the same number offline. The action's branch
// (X-Branch-Scope) is the phone's selected branch, where a new customer is created.
const customerCreate = z.object({ name: z.string().trim().min(2).max(100), phone: z.string().trim().min(5).max(20),
  address: text(255).optional(), notes: text(1000).optional() }).strict();
/** A repair or sale for a customer quick-added on the phone names that customer's action. */
const customerParent = (what: string) => ({ parentField: 'customerActionId', parentType: 'customer.create', parent: 'new customer', photo: '', exists: '',
  missing: `The new customer for this ${what} never reached the shop PC.`,
  refused: `The shop PC refused the new customer, so this ${what} was not saved. Add the customer again, then redo the ${what}.` });
/** Follow-ups: the payload field naming the parent action, and the parent's type. */
const FOLLOW_UPS: Record<string, { parentField: string; parentType: string; parent: string; photo: string; exists: string; missing?: string; refused?: string }> = {
  'expense.photo': { parentField: 'expenseActionId', parentType: 'expense.create', parent: 'expense', photo: 'receipt', exists: 'EXPENSE_PHOTO_EXISTS' },
  'cheque.photo': { parentField: 'chequeActionId', parentType: 'cheque.receive', parent: 'cheque', photo: 'cheque', exists: 'CHEQUE_PHOTO_EXISTS' },
  // A photo of a job the PC already has names serviceJobId instead and waits for nothing.
  // The PC answers a repeated X-Photo-Key with the first photo, so there is no "exists" refusal.
  'service_job.photo': { parentField: 'jobActionId', parentType: 'service_job.create', parent: 'service job', photo: 'repair', exists: 'SERVICE_JOB_PHOTO_EXISTS' },
  // Replacing a product's image twice is harmless, so there is no "exists" refusal either.
  'product.image': { parentField: 'productActionId', parentType: 'product.create', parent: 'product', photo: 'product', exists: 'PRODUCT_IMAGE_EXISTS' },
  // Not a photo: "Send now" on a new transfer waits for its create the same way.
  'stock_transfer.send': { parentField: 'transferActionId', parentType: 'stock_transfer.create', parent: 'transfer', photo: '', exists: '' },
  // Only when the payload names customerActionId; with a customerId they wait for nothing.
  'service_job.create': customerParent('repair'),
  'sales_order.new_sale': customerParent('sale'),
};
const followUpMissing = (followUp: { parent: string; photo: string; missing?: string }) => followUp.missing ?? (followUp.photo
  ? `The ${followUp.parent} for this ${followUp.photo} photo never reached the shop PC.` : `The ${followUp.parent} to send never reached the shop PC.`);
const followUpRefused = (followUp: { parent: string; photo: string; refused?: string }) => followUp.refused ?? (followUp.photo
  ? `The shop PC refused the ${followUp.parent}, so its ${followUp.photo} photo was not attached.` : `The shop PC refused the ${followUp.parent}, so it was not sent.`);
/** How many parents stand before an action: a job photo waits for its job, which may wait for its customer. */
export const followUpDepth = (type: string): number => {
  const followUp = FOLLOW_UPS[type];
  return followUp ? 1 + followUpDepth(followUp.parentType) : 0;
};
/** Claims a follow-up may wait for its parent before it is refused (about 20 relay leases). */
/**
 * How long a receipt photo waits for its expense. Time, not claims: an expense the PC
 * keeps failing on (busy, 5xx, out of time) must not use up its photo's chances.
 * Seven days matches the relay's limit for a photo that never arrives.
 */
export const PARENT_WAIT_MS = 7 * 86400000;
const LEASE_MS = 5 * 60000;
const waitedMs = (action: ClaimedAction) => {
  const received = action.receivedAt ? new Date(action.receivedAt).getTime() : NaN;
  // An older relay without receivedAt: each further claim is one lease later.
  return Number.isFinite(received) ? Date.now() - received : Math.max(0, action.attempts - 1) * LEASE_MS;
};

type PcRequest = {
  path: string; body: unknown; method?: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** The action's photo is the body: a new bill page (upload) or a retaken one (replace). */
  bill?: { billGroupId?: string; upload: boolean };
  /** After a purchase from a bill: attach that bill to the new purchase. */
  linkBillId?: string;
  /** A service job photo: the action id goes as X-Photo-Key, so a repeat returns the first photo. */
  photoKey?: boolean;
  /** A job status move: read the job first (see serviceJobPrecheck). */
  job?: { id: string; target: ServiceJobStatus; from?: ServiceJobStatus; date?: string };
  /** A job edit: read the job first, so nothing changed on the PC meanwhile is overwritten (see serviceJobEditPrecheck). */
  jobEdit?: { id: string; fields: ServiceJobEdit; was: ServiceJobEdit };
  /** A transfer move: read the transfer first (see transferPrecheck). */
  transfer?: { id: string; move: 'send' | 'receive' | 'cancel'; from?: 'DRAFT' | 'SENT';
    lines?: { lineId: string; receivedQuantity: number; shortQuantity: number }[] };
  /** An approval move on a return or request: read it first (see salesReturnPrecheck). */
  salesReturn?: { move: 'approve' | 'reject' | 'reviewed' | 'reverse'; id: string };
};
/** Money moves that carry the day the staff recorded them, not the day the PC applies them. */
const DATED_ACTIONS = new Set(['deposit.create', 'treasury_handover.create', 'expense.create', 'cheque.receive', 'cheque.deposit', 'cheque.clear', 'cheque.bounce',
  'service_job.create', 'service_job.status']);
/** The business day the phone recorded the action on; today if unknown, and never a future day. */
export function recordedBusinessDate(action: Pick<ClaimedAction, 'createdAt'>, today = todayInBusinessTimezone()) {
  const at = action.createdAt ? new Date(action.createdAt) : null;
  if (!at || !Number.isFinite(at.getTime())) return today;
  const day = timestampToBusinessDate(getBusinessTimezone(), at);
  return day > today ? today : day;
}
/** Customer payments: the PC refuses staff payments dated other than today. */
const STAFF_TODAY_ACTIONS = new Set(['deposit.create', 'cheque.receive', 'customer_payment.create']);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/**
 * The business date the worker sends. A staff payment that syncs the next
 * morning is posted on the day it reaches the PC, the only day the PC accepts
 * from staff. Admins keep the day they recorded (a customer payment: the date
 * chosen on the phone), moved to today only if that day is closed.
 */
export function actionBusinessDate(action: Pick<ClaimedAction, 'type' | 'createdAt' | 'payload'>, role: string, today = todayInBusinessTimezone()) {
  if (STAFF_TODAY_ACTIONS.has(action.type) && role !== 'ADMIN') return today;
  if (action.type === 'customer_payment.create') {
    const chosen = (action.payload as { paymentDate?: unknown } | null)?.paymentDate;
    return typeof chosen === 'string' && DAY.test(chosen) ? chosen : undefined;
  }
  if (action.type === 'deposit.create') {
    const chosen = (action.payload as { businessDate?: unknown } | null)?.businessDate;
    if (typeof chosen === 'string' && DAY.test(chosen)) return chosen;
  }
  return DATED_ACTIONS.has(action.type) ? recordedBusinessDate(action, today) : undefined;
}
function actionRequest(action: ClaimedAction, parentResult?: Record<string, unknown>, businessDate?: string): PcRequest {
  const dated = businessDate ? { businessDate } : {};
  switch (action.type) {
    case 'treasury_handover.create': {
      const handover = handoverCreate.parse(action.payload);
      return { path: '/treasury/handovers', body: { ...handover, ...dated, requestId: action.id } };
    }
    case 'treasury_handover.confirm':
      return { path: `/treasury/handovers/${handoverDecision.parse(action.payload).voucherId}/confirm`, body: {} };
    case 'treasury_handover.reject': {
      const decision = handoverReject.parse(action.payload);
      return { path: `/treasury/handovers/${decision.voucherId}/reject`, body: { reason: decision.reason } };
    }
    case 'expense.create':
      return { path: '/treasury/expenses', body: { ...expenseCreate.parse(action.payload), ...dated, requestId: action.id } };
    case 'expense.photo': {
      expensePhoto.parse(action.payload);
      return { path: `/treasury/expenses/${id.parse(parentResult?.id)}/photo`, bill: { upload: false }, body: undefined };
    }
    case 'deposit.create': {
      const { customerId, ...deposit } = depositCreate.parse(action.payload);
      return { path: `/treasury/customers/${customerId}/advances`, body: { ...deposit, businessDate: businessDate ?? todayInBusinessTimezone(), requestId: action.id } };
    }
    case 'deposit.use': {
      const { depositId, salesOrderId } = depositUse.parse(action.payload);
      return { path: `/treasury/deposits/${depositId}/use`, body: { salesOrderId, requestId: action.id } };
    }
    case 'deposit.release': {
      const { depositId, salesOrderId } = depositRelease.parse(action.payload);
      return { path: `/treasury/deposits/${depositId}/release`, body: salesOrderId ? { salesOrderId } : {} };
    }
    case 'deposit.cancel': {
      const { depositId, boxId, refund } = depositCancel.parse(action.payload);
      return { path: `/treasury/deposits/${depositId}/cancel`, body: { boxId, ...(refund ? { refund } : {}), requestId: action.id } };
    }
    case 'deposit.cancel_old': {
      const { prepaidId, boxIds, refund } = depositCancelOld.parse(action.payload);
      return { path: `/treasury/deposits/old/${prepaidId}/cancel`, body: { boxIds, ...(refund ? { refund } : {}), requestId: action.id } };
    }
    case 'cheque.receive': {
      const input = chequeReceive.parse(action.payload);
      const date = businessDate ?? todayInBusinessTimezone();
      if (input.target === 'ADVANCE') {
        return { path: `/treasury/customers/${input.customerId}/advances`, body: { amount: input.amount, currency: input.currency,
          businessDate: date, paymentMethod: 'CHECK', cheque: input.cheque, ...(input.note ? { note: input.note } : {}),
          ...(input.salesOrderId ? { salesOrderId: input.salesOrderId } : {}), requestId: action.id } };
      }
      return { path: `/${input.target === 'DEBT' ? 'debts' : 'installment-plans'}/${input.targetId}/payments`, body: { amount: input.amount,
        currency: input.currency, paymentDate: date, paymentMethod: 'CHECK', cheque: input.cheque, ...(input.note ? { notes: input.note } : {}),
        idempotencyKey: action.id } };
    }
    case 'cheque.photo': {
      const photo = chequePhoto.parse(action.payload);
      return { path: `/treasury/cheques/${id.parse(parentResult?.chequeId)}/photo?side=${photo.side}`, bill: { upload: false }, body: undefined };
    }
    case 'cheque.deposit': {
      const deposit = chequeDeposit.parse(action.payload);
      return { path: `/treasury/cheques/${deposit.chequeId}/deposit`, body: { bankBoxId: deposit.bankBoxId, ...dated } };
    }
    case 'cheque.clear':
      return { path: `/treasury/cheques/${chequeClear.parse(action.payload).chequeId}/clear`, body: { ...dated } };
    case 'cheque.bounce': {
      const bounce = chequeBounce.parse(action.payload);
      return { path: `/treasury/cheques/${bounce.chequeId}/bounce`, body: { reason: bounce.reason, ...dated } };
    }
    case 'service_job.create': {
      const { customerActionId, ...job } = serviceJobCreate.parse(action.payload);
      // A quick-added customer: the one the PC created or matched for that action.
      if (customerActionId) job.customerId = id.parse(parentResult?.id);
      // Received on the day the phone recorded it; the action id makes a repeat return the same job.
      return { path: '/service-jobs', body: { ...job, serviceCreatedDate: job.serviceCreatedDate ?? businessDate ?? todayInBusinessTimezone(), status: 'RECEIVED',
        warrantyStatus: job.warrantyStatus ?? 'UNKNOWN', idempotencyKey: action.id } };
    }
    case 'service_job.status': {
      const { serviceJobId, fromStatus, date, ...answers } = serviceJobStatus.parse(action.payload);
      // The date this move needs (sent, back from the company, handed back) is added after the job is read.
      return { path: `/service-jobs/${serviceJobId}/status`, body: answers,
        job: { id: serviceJobId, target: answers.status, from: fromStatus, date } };
    }
    case 'service_job.update': {
      const { serviceJobId, was, ...fields } = serviceJobUpdate.parse(action.payload);
      return { path: `/service-jobs/${serviceJobId}`, method: 'PATCH', body: fields, ...(was ? { jobEdit: { id: serviceJobId, fields, was } } : {}) };
    }
    case 'service_job.cancel': {
      const cancel = serviceJobCancel.parse(action.payload);
      return { path: `/service-jobs/${cancel.serviceJobId}/cancel`, body: cancel.reason ? { reason: cancel.reason } : {},
        job: { id: cancel.serviceJobId, target: 'CANCELLED' } };
    }
    case 'service_job.reopen': {
      const reopen = serviceJobReopen.parse(action.payload);
      return { path: `/service-jobs/${reopen.serviceJobId}/reopen`, body: { status: reopen.status, ...(reopen.reason ? { reason: reopen.reason } : {}) },
        job: { id: reopen.serviceJobId, target: reopen.status } };
    }
    case 'service_job.photo': {
      const photo = serviceJobPhoto.parse(action.payload);
      const jobId = 'serviceJobId' in photo ? photo.serviceJobId : id.parse(parentResult?.id);
      return { path: `/service-jobs/${jobId}/photos?stage=${photo.stage}`, bill: { upload: false }, body: undefined, photoKey: true };
    }
    case 'stock_transfer.create': {
      // The PC accepts it only when the action's branch (X-Branch-Scope) is the source branch.
      return { path: '/inventory/transfers', body: { ...transferCreate.parse(action.payload), idempotencyKey: action.id } };
    }
    case 'stock_transfer.send': {
      const send = transferSend.parse(action.payload);
      const transferId = 'transferId' in send ? send.transferId : id.parse(parentResult?.id);
      return { path: `/inventory/transfers/${transferId}/send`, body: 'places' in send && send.places ? { places: send.places } : {}, transfer: { id: transferId, move: 'send' } };
    }
    case 'stock_transfer.receive': {
      const { transferId, ...receipt } = transferReceive.parse(action.payload);
      return { path: `/inventory/transfers/${transferId}/receive`, body: receipt, transfer: { id: transferId, move: 'receive', lines: receipt.items } };
    }
    case 'stock_transfer.cancel': {
      const cancel = transferCancel.parse(action.payload);
      return { path: `/inventory/transfers/${cancel.transferId}/cancel`, body: { reason: cancel.reason },
        transfer: { id: cancel.transferId, move: 'cancel', from: cancel.fromStatus } };
    }
    case 'product.create': {
      // The action id is the PC's repeat key: a resend returns the same product.
      return { path: '/products', body: { ...productCreate.parse(action.payload), idempotencyKey: action.id } };
    }
    case 'product.update': {
      const { productId, ...fields } = productUpdate.parse(action.payload);
      return { path: `/products/${productId}`, method: 'PATCH', body: fields };
    }
    case 'product.pricing': {
      const { productId, ...pricing } = productPricing.parse(action.payload);
      return { path: `/products/${productId}/pricing`, method: 'PATCH', body: pricing };
    }
    case 'product.image': {
      const photo = productImage.parse(action.payload);
      const productId = 'productId' in photo ? photo.productId : id.parse(parentResult?.id);
      return { path: `/products/${productId}/image`, method: 'PUT', bill: { upload: false }, body: undefined };
    }
    case 'sales_return.create': {
      const { salesOrderId, ...ret } = returnCreate.parse(action.payload);
      // The action id is the PC's repeat key. The phone is PIN-unlocked, which the PC accepts in place of
      // the typed account password (see the pinConfirmed token below).
      return { path: `/sales-orders/${salesOrderId}/return`, body: { ...ret, idempotencyKey: action.id } };
    }
    case 'sales_return.review': {
      const review = returnReview.parse(action.payload);
      if (review.decision === 'reviewed') return { path: `/sales-returns/${review.salesReturnId}/review`, body: {},
        salesReturn: { move: 'reviewed', id: review.salesReturnId } };
      const { requestId, decision, ...fields } = review;
      return { path: `/sales-returns/requests/${requestId}/${decision}`, body: fields, salesReturn: { move: decision, id: requestId } };
    }
    case 'print_job.create': {
      const job = printJobCreate.parse(action.payload);
      return { path: '/print-jobs', body: { ...job, productIds: [...new Set(job.productIds)], idempotencyKey: action.id } };
    }
    case 'stock_exception.report':
      return { path: '/inventory/stock-exceptions', body: { ...exceptionReport.parse(action.payload), idempotencyKey: action.id } };
    case 'stock_exception.status': {
      const { exceptionId, ...move } = exceptionStatus.parse(action.payload);
      return { path: `/inventory/stock-exceptions/${exceptionId}/status`, body: move };
    }
    case 'stock_exception.close': {
      const { exceptionId, ...close } = exceptionClose.parse(action.payload);
      return { path: `/inventory/stock-exceptions/${exceptionId}/close`, body: close };
    }
    case 'customer.create':
      // The same phone in the branch answers the existing customer (matched), never a duplicate.
      return { path: '/customers', body: { ...customerCreate.parse(action.payload), matchPhone: true } };
    case 'sales_return.reverse': {
      const { salesReturnId, ...reversal } = returnReverse.parse(action.payload);
      return { path: `/sales-returns/${salesReturnId}/reverse`, body: reversal, salesReturn: { move: 'reverse', id: salesReturnId } };
    }
  }
  const payload = object.parse(action.payload);
  const body: Record<string, unknown> = { ...payload, idempotencyKey: action.id };
  if (action.type === 'sales_order.new_sale' && 'customerActionId' in body) {
    // A quick-added customer: the one the PC created or matched for that action.
    const { customerActionId, ...sale } = body;
    id.parse(customerActionId);
    return { path: '/sales-orders/new-sale', body: { ...sale, customerId: id.parse(parentResult?.id) } };
  }
  switch (action.type) {
    case 'sales_order.create': return { path: '/sales-orders', body };
    // B04C1: the action id is the move's repeat key.
    case 'warehouse.move': return { path: '/inventory/warehouses/moves', body };
    // M10 New sale: the action id is the sale's idempotency key, so a replay is the same sale.
    case 'sales_order.new_sale': return { path: '/sales-orders/new-sale', body };
    case 'customer_payment.create': {
      const { targetType, targetId, ...payment } = body;
      const target = id.parse(targetId);
      // The worker decides the date (see paymentDateFor); the phone's own is only the admin's choice.
      if (businessDate) payment.paymentDate = businessDate;
      const route = z.enum(['DEBT', 'INSTALLMENT_PLAN']).parse(targetType) === 'DEBT' ? 'debts' : 'installment-plans';
      return { path: `/${route}/${target}/payments`, body: payment };
    }
    case 'supplier_payment.create': {
      const { supplierId, ...payment } = body;
      if (payment.type !== 'SUPPLIER_PAYMENT') throw new Error('Only supplier payments are supported.');
      return { path: `/suppliers/${id.parse(supplierId)}/transactions`, body: payment };
    }
    case 'stock_movement.create': {
      // The PC finds an earlier write by this reference (repeat protection).
      const { productId, accountPassword: _never, idempotencyKey: _key, ...movement } = body;
      return { path: `/products/${id.parse(productId)}/stock-movements`,
        body: { ...movement, referenceType: 'SYNC_ACTION', referenceId: action.id } };
    }
    case 'stock_receiving.create': return { path: '/inventory/receivings', body };
    case 'supplier_purchase.create': {
      const { supplierId, billId, ...purchase } = body;
      return { path: `/suppliers/${id.parse(supplierId)}/purchases`, body: purchase,
        ...(billId === undefined ? {} : { linkBillId: id.parse(billId) }) };
    }
    case 'supplier_bill.link': {
      // A purchase or a payment: the PC routes a purchase with stock to its receiving.
      const link = z.object({ billId: id, transactionId: id }).strict().parse(payload);
      return { path: `/supplier-bills/${link.billId}`, method: 'PATCH', body: { supplierTransactionId: link.transactionId } };
    }
    case 'supplier_bill.delete': {
      const remove = z.object({ billId: id, wholeBill: z.boolean() }).strict().parse(payload);
      return { path: `/supplier-bills/${remove.billId}?bill=${remove.wholeBill}`, method: 'DELETE', body: undefined };
    }
    case 'supplier_bill.replace': {
      const page = z.object({ billId: id }).strict().parse(payload);
      return { path: `/supplier-bills/${page.billId}/replace`, bill: { upload: false }, body: undefined };
    }
    case 'prepaid.create': {
      const { customerId, ...prepaid } = body;
      return { path: `/customers/${id.parse(customerId)}/prepaid-purchases`, body: prepaid };
    }
    case 'supplier_bill.upload': {
      const bill = z.object({ supplierId: id, note: z.string().max(2000).optional(), billGroupId: id.optional() }).strict().parse(payload);
      return { path: `/suppliers/${bill.supplierId}/bills${bill.note ? '?note=' + encodeURIComponent(bill.note) : ''}`,
        bill: { billGroupId: bill.billGroupId, upload: true }, body: undefined };
    }
    default: throw new Error('Unsupported action');
  }
}

function keyFields(data: Record<string, any>, actionId: string): Prisma.InputJsonObject {
  const result: Record<string, Prisma.InputJsonValue> = {};
  for (const key of ['id', 'number', 'jobNumber', 'orderNumber', 'referenceNumber', 'supplierId', 'customerId', 'currency', 'totalAmount', 'amount', 'transactionDate', 'status', 'billGroupId']) {
    if (typeof data[key] === 'string' || typeof data[key] === 'number') result[key] = data[key];
  }
  // Stock moves answer { changed, message, product, movement }.
  if (data.movement && typeof data.movement.id === 'string') result.id = data.movement.id;
  if (data.product && typeof data.product.stockQuantity === 'number') {
    result.productId = data.product.id;
    result.stockQuantity = data.product.stockQuantity;
  }
  if (data.changed === false && typeof data.message === 'string') result.message = data.message;
  if (Array.isArray(data.payments)) {
    const payments = data.payments.filter((p: any) => p.idempotencyKey === actionId).map((p: any) => ({ id: p.id, idempotencyKey: actionId }));
    result.payments = payments;
    if (payments[0]) result.id = payments[0].id;
  }
  return result;
}

export async function applyAction(action: ClaimedAction, relay: Pick<WorkerRelay, 'request'>, deadline: number, deps = defaults) {
  const report = (outcome: { status: string; result: unknown }) => relay.request(`/outbox/${action.id}/result`, outcome);
  const previous = await deps.previous(action.id);
  if (previous) { await report({ status: previous.status, result: previous.result }); return; }
  const reportFailed = async () => {
    await report({ status: 'failed', result: { reason: 'PC_ERROR' } });
    // Older test doubles and callers may not pass it; a lost note never blocks the result.
    try { await deps.failed?.(action); } catch { /* the phone still shows it failed */ }
  };
  const remember = async (outcome: Outcome) => {
    const stored = await deps.remember(action, outcome);
    await report({ status: stored.status, result: stored.result });
  };
  if (!supported.has(action.type)) { await remember({ status: 'refused', result: { reason: 'UNSUPPORTED_ACTION' } }); return; }
  const user = await deps.user(action.userId);
  if (!user || !user.isActive || user.deletedAt) { await remember({ status: 'refused', result: { reason: 'USER_INACTIVE' } }); return; }
  if(action.type==='report.request'){
    let input:{reportId:string;filters:{period:'thisMonth'|'lastMonth'|'today'|'thisWeek'|'custom';from?:string;to?:string;month?:string}};
    try{
      input=z.object({reportId:z.string(),filters:z.object({period:z.enum(['thisMonth','lastMonth','today','thisWeek','custom']),from:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),to:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),month:z.string().regex(/^\d{4}-\d{2}$/).optional()}).strict()}).strict().parse(action.payload);
      reportDefinition(input.reportId);
    }catch{await remember({status:'refused',result:{code:'VALIDATION_ERROR',message:'Choose a valid report and filters.'}});return;}
    try{
      const result=await readReport(input.reportId,input.filters,path=>pcRead(path,action.branchId,user,deadline,deps.fetch));
      if(result.tooLarge||Buffer.byteLength(JSON.stringify(result),'utf8')>REPORT_LIMIT){await remember({status:'refused',result:{code:'REPORT_TOO_LARGE',message:'Open this report on the shop Wi-Fi.'}});return;}
      await remember({status:'applied',result:JSON.parse(JSON.stringify({report:result,reportId:input.reportId,filters:input.filters,updatedAt:new Date().toISOString()}))});
    }catch(error){
      if(error instanceof CycleExpired)throw error;
      if(error instanceof PcReadError&&error.status>=400&&error.status<500)await remember({status:'refused',result:{code:error.code,message:error.pcMessage}});
      else if(action.attempts>=5)await reportFailed();
    }
    return;
  }
  if (action.type === 'warranty.lookup') {
    let input: z.infer<typeof warrantyLookup>;
    try { input = warrantyLookup.parse(action.payload); }
    catch { await remember({ status: 'refused', result: { code: 'VALIDATION_ERROR', message: 'Scan a product or enter a serial number.' } }); return; }
    try {
      const result = await readWarranty(input, (path) => pcRead(path, action.branchId, user, deadline, deps.fetch));
      await remember({ status: 'applied', result: JSON.parse(JSON.stringify({ ...result, updatedAt: new Date().toISOString() })) });
    } catch (error) {
      if (error instanceof CycleExpired) throw error;
      if (error instanceof PcReadError && error.status >= 400 && error.status < 500) await remember({ status: 'refused', result: { code: error.code, message: error.pcMessage } });
      else if (action.attempts >= 5) await reportFailed();
    }
    return;
  }
  let parentResult: Record<string, unknown> | undefined;
  const followUp = FOLLOW_UPS[action.type];
  if (followUp) {
    const parentId = z.object({ [followUp.parentField]: id }).safeParse(action.payload);
    const previous = parentId.success ? await deps.previous(parentId.data[followUp.parentField] as string) : null;
    if (parentId.success && !previous) {
      // The parent has not been applied yet (not sent, waiting or failing for now):
      // leave the photo for a later claim.
      if (waitedMs(action) < PARENT_WAIT_MS) return;
      await remember({ status: 'refused', result: { code: 'PARENT_NOT_APPLIED', message: followUpMissing(followUp) } }); return;
    }
    if (previous && (previous.type !== followUp.parentType || previous.status !== 'applied')) {
      await remember({ status: 'refused', result: { code: 'PARENT_REFUSED', message: followUpRefused(followUp) } }); return;
    }
    parentResult = previous?.result as Record<string, unknown> | undefined;
  }
  if (action.type === 'cheque.photo' && typeof parentResult?.chequeId !== 'string') {
    await remember({ status: 'refused', result: { code: 'CHEQUE_NOT_FOUND', message: 'The shop PC has no cheque for this photo.' } }); return;
  }
  const today = todayInBusinessTimezone();
  const businessDate = actionBusinessDate(action, user.role, today);
  let request: PcRequest;
  try { request = actionRequest(action, parentResult, businessDate); }
  catch {
    await remember({ status: 'refused', result: { code: 'VALIDATION_ERROR', message: 'The queued action has invalid fields or is missing its target.' } }); return;
  }
  if (request.transfer) {
    let check: { done?: Record<string, unknown>; refuse?: { code: string; message: string } };
    try { check = await transferPrecheck(request, (path) => pcRead(path, action.branchId, user, deadline, deps.fetch)); }
    catch (error) {
      if (error instanceof CycleExpired) throw error;
      if (error instanceof PcReadError && error.status >= 400 && error.status < 500) await remember({ status: 'refused', result: { code: error.code, message: error.pcMessage } });
      else if (action.attempts >= 5) await reportFailed();
      return;
    }
    if (check.refuse) { await remember({ status: 'refused', result: check.refuse }); return; }
    if (check.done) { await remember({ status: 'applied', result: check.done as Prisma.InputJsonObject }); return; }
  }
  if (request.job || request.jobEdit) {
    // A job move: the PC's current status decides the date it needs, and tells a
    // repeat (already there) from a move the phone made on an out-of-date copy.
    let check: { done?: Record<string, unknown>; refuse?: { code: string; message: string } };
    const read = (path: string) => pcRead(path, action.branchId, user, deadline, deps.fetch);
    try { check = request.jobEdit ? await serviceJobEditPrecheck(request, read) : await serviceJobPrecheck(request, businessDate ?? today, read); }
    catch (error) {
      if (error instanceof CycleExpired) throw error;
      if (error instanceof PcReadError && error.status >= 400 && error.status < 500) await remember({ status: 'refused', result: { code: error.code, message: error.pcMessage } });
      else if (action.attempts >= 5) await reportFailed();
      return;
    }
    if (check.refuse) { await remember({ status: 'refused', result: check.refuse }); return; }
    if (check.done) { await remember({ status: 'applied', result: check.done as Prisma.InputJsonObject }); return; }
  }
  if (request.salesReturn) {
    // An approval move: read the request or return as the user. Already decided or reversed that way
    // (a repeat after a lost answer): done. Decided the other way, or by someone else since the phone
    // last looked: refused, so nothing is decided twice.
    let check: { done?: Record<string, unknown>; refuse?: { code: string; message: string } };
    try { check = await salesReturnPrecheck(request, (path) => pcRead(path, action.branchId, user, deadline, deps.fetch)); }
    catch (error) {
      if (error instanceof CycleExpired) throw error;
      if (error instanceof PcReadError && error.status >= 400 && error.status < 500) await remember({ status: 'refused', result: { code: error.code, message: error.pcMessage } });
      else if (action.attempts >= 5) await reportFailed();
      return;
    }
    if (check.refuse) { await remember({ status: 'refused', result: check.refuse }); return; }
    if (check.done) { await remember({ status: 'applied', result: check.done as Prisma.InputJsonObject }); return; }
  }
  const headers: Record<string, string> = {
    // pinConfirmed: the paired phone was unlocked with its PIN. Only this
    // worker signs it; it stands in for the password on admin stock changes.
    Authorization: 'Bearer ' + jwt.sign({ userId: user.id, role: user.role, pinConfirmed: true }, requireSecretEnv('JWT_SECRET'), { expiresIn: '2m' }),
    'X-Branch-Scope': action.branchId, 'X-Sync-Action': action.id,
    'Content-Type': 'application/json',
  };
  let body: BodyInit = JSON.stringify(request.body);
  if (request.bill) {
    // Relay errors leave the lease retryable, including errors retrieving a photo.
    const blob = await relay.request(`/outbox/${action.id}/blob`, undefined, true);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(blob.mime) || blob.bytes.byteLength > 2 * 1024 * 1024) {
      await remember({ status: 'refused', result: { code: 'INVALID_PHOTO', message: `The ${followUp?.photo || 'bill'} photo format or size is invalid.` } }); return;
    }
    headers['Content-Type'] = blob.mime;
    if (request.bill.upload) headers['X-Receipt-Id'] = action.id;
    if (request.photoKey) headers['X-Photo-Key'] = action.id;
    if (request.bill.billGroupId) headers['X-Bill-Group'] = request.bill.billGroupId;
    body = blob.bytes;
  }
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new CycleExpired();
  let response!: Response;
  let data: any;
  const send = async () => {
    response = await deps.fetch(`http://127.0.0.1:${Number(process.env.PORT || 3001)}/api/v1${request.path}`, {
      method: request.method ?? 'POST', headers, body: request.body === undefined && !request.bill ? undefined : body, redirect: 'error',
      signal: AbortSignal.timeout(Math.max(1000, Math.min(20000, deadline - Date.now()))),
    });
    data = await response.json();
  };
  try {
    await send();
    // A repeat of a deposit that was moved to today no longer matches its own day: ask for today's.
    const movedDeposit = data?.error?.code === 'IDEMPOTENCY_CONFLICT' && request.path.endsWith('/advances');
    if (businessDate && businessDate !== today && response!.status === 409 && (movedDeposit || data?.error?.code === 'TREASURY_DATE_CLOSED')) {
      // That day is closed now: post on today, as the PC itself does for a late confirm.
      request = actionRequest(action, parentResult, today);
      body = JSON.stringify(request.body);
      await send();
    }
  } catch {
    if (action.attempts >= 5) await reportFailed();
    return;
  }
  if (response.ok) {
    const result={...keyFields(data.data??{},action.id)};
    if (request.linkBillId && typeof result.id === 'string') {
      // Best effort, as on the phone over Wi-Fi: the purchase stands either way.
      try {
        const linked = await deps.fetch(`http://127.0.0.1:${Number(process.env.PORT || 3001)}/api/v1/supplier-bills/${request.linkBillId}`, {
          method: 'PATCH', headers, body: JSON.stringify({ supplierTransactionId: result.id }), redirect: 'error',
          signal: AbortSignal.timeout(Math.max(1000, Math.min(20000, deadline - Date.now()))),
        });
        result.billLinked = linked.ok;
        if (!linked.ok) result.billMessage = 'The purchase was saved, but the bill could not be attached. It stays in the bills inbox.';
      } catch {
        result.billLinked = false;
        result.billMessage = 'The purchase was saved, but the bill could not be attached. It stays in the bills inbox.';
      }
    }
    if(action.type==='customer_payment.create'&&typeof result.id==='string'){
      try{
        const payment=await pcRead(`/payments/${encodeURIComponent(result.id)}/receipt`,action.branchId,user,deadline,deps.fetch);
        const settings=await pcRead('/business-settings',action.branchId,user,deadline,deps.fetch);
        const business=Object.fromEntries(['shopName','address','phone','email','taxNumber'].map(key=>[key,settings[key]??null]));
        result.receipt=JSON.parse(JSON.stringify({payment,business,updatedAt:new Date().toISOString()}));
      }catch(error){if(error instanceof CycleExpired)throw error;if(action.attempts>=5)await reportFailed();return;}
    }
    if (action.type === 'sales_return.create') {
      // The PC either posted the return (201) or kept it as a request for an admin (202), with its reasons.
      const answer = data.data ?? {};
      if (response.status === 202) {
        result.outcome = 'REQUESTED';
        result.requestId = typeof answer.id === 'string' ? answer.id : null;
        const codes: string[] = Array.isArray(answer.approvalReasons) ? answer.approvalReasons.filter((code: unknown): code is string => typeof code === 'string') : [];
        result.approvalReasons = codes;
        result.approvalMessages = codes.map(approvalReasonWords);
      } else {
        result.outcome = 'POSTED';
        result.returnId = typeof answer.id === 'string' ? answer.id : null;
        if (typeof answer.returnNumber === 'string') result.returnNumber = answer.returnNumber;
        if (typeof answer.refundMethod === 'string') result.refundMethod = answer.refundMethod;
        if (typeof answer.refundableAmount === 'string') result.refundableAmount = answer.refundableAmount;
        if (typeof answer.reviewStatus === 'string') result.reviewStatus = answer.reviewStatus;
      }
    }
    if (action.type === 'customer.create') {
      // The phone shows who it is: a new customer, or the existing one with that phone.
      const customer = data.data ?? {};
      if (typeof customer.name === 'string') result.name = customer.name;
      if (typeof customer.phone === 'string') result.phone = customer.phone;
      result.matched = customer.matched === true;
    }
    if (action.type === 'cheque.receive') {
      // The photos that follow need the cheque the PC recorded with this payment.
      const cheque = await deps.chequeFor(typeof data.data?.paymentId === 'string' ? data.data.paymentId : null, action.id);
      result.paymentId = cheque?.paymentId ?? null;
      result.chequeId = cheque?.id ?? null;
    }
    await remember({ status: 'applied', result });
  }
  else if (followUp && data.error?.code === followUp.exists) {
    // Only this follow-up attaches the phone's photo: a repeat after a lost answer is done.
    await remember({ status: 'applied', result: { alreadyAttached: true } });
  }
  else if (response.status >= 400 && response.status < 500) {
    await remember({ status: 'refused', result: {
      code: typeof data.error?.code === 'string' ? data.error.code : 'PC_REFUSED',
      message: typeof data.error?.message === 'string' ? data.error.message : 'The shop PC refused this action.',
    } });
  } else if (action.attempts >= 5) await reportFailed();
}

export async function applyClaimedActions(relay: Pick<WorkerRelay, 'request'>, deadline: number, deps = defaults) {
  const claimed: ClaimedAction[] = await relay.request('/outbox/claim', { limit: 20 });
  // A follow-up and its parent can reach the relay in either order (same-millisecond
  // phone rows), so follow-ups go after their parents and find them already applied:
  // a quick-added customer, then its repair or sale, then that repair's photos.
  const actions = [...claimed].map((action, index) => ({ action, index }))
    .sort((a, b) => followUpDepth(a.action.type) - followUpDepth(b.action.type) || a.index - b.index).map(({ action }) => action);
  const moved: CashOwner[] = [];
  for (const action of actions) {
    if (Date.now() >= deadline) break;
    await applyAction(action, relay, deadline, deps);
    // Money moved in a box: the scheduler sends this user's and branch's funds figures at once.
    if (MONEY_ACTIONS.has(action.type) && (await deps.previous(action.id))?.status === 'applied') moved.push({ userId: action.userId, branchId: action.branchId });
  }
  return moved;
}

const STATUS_WORDS: Record<string, string> = {
  RECEIVED: 'received', INSPECTION_PENDING: 'waiting for inspection', IN_WORKSHOP_REPAIR: 'in repair', SENT_TO_COMPANY: 'at the company',
  COMPANY_HOME_MAINTENANCE: 'with the company for a home visit', WAITING_FOR_PART: 'waiting for a part', WAITING_CUSTOMER_APPROVAL: 'waiting for the customer',
  RETURNED_TO_COMPANY: 'returned to the company', READY_FOR_PICKUP: 'ready for pickup', DELIVERED_TO_CUSTOMER: 'handed back', PRODUCT_EXCHANGE: 'exchanged', CANCELLED: 'cancelled', NOT_REPAIRABLE: 'not repairable',
};
/**
 * Before a job status move, cancel or reopen: read the job as the user. Already at
 * the target (a repeat after a lost answer): done. Moved on since the phone saw it:
 * refused, never moved twice. Otherwise the move gets the date the PC's own rule
 * (requiredDateForTransition) asks for, as the day the phone recorded it.
 */
export async function serviceJobPrecheck(request: PcRequest, day: string, read: (path: string) => Promise<any>):
  Promise<{ done?: Record<string, unknown>; refuse?: { code: string; message: string } }> {
  const move = request.job!;
  const current = await read(`/service-jobs/${encodeURIComponent(move.id)}`) as { id: string; jobNumber: string; status: ServiceJobStatus };
  if (current.status === move.target) return { done: { id: current.id, jobNumber: current.jobNumber, status: current.status, alreadyDone: true } };
  if (move.from && current.status !== move.from) {
    return { refuse: { code: 'SERVICE_JOB_STATUS_CHANGED', message: `Job ${current.jobNumber} is now ${STATUS_WORDS[current.status] ?? current.status} on the shop PC. Check it and try again.` } };
  }
  if (move.from && !isTerminalServiceStatus(current.status)) {
    const field = requiredDateForTransition(current.status, move.target);
    if (field) (request.body as Record<string, unknown>)[field] = move.date ?? day;
  }
  return {};
}

const EDIT_WORDS: Record<keyof ServiceJobEdit, string> = {
  notes: 'note', estimatedPrice: 'estimate', serialNumber: 'serial number', accessoriesReceived: 'accessories', quantity: 'quantity', requestedPartName: 'requested part',
  issueDescription: 'reported problem', finalPrice: 'final charge', routingDecision: 'repair route', repairById: 'taken by', companyName: 'company',
  warrantyStatus: 'warranty', warrantyProvider: 'warranty provider', warrantyExpiresAt: 'warranty expiry', sentToCompanyDate: 'date sent',
  receivedFromCompanyDate: 'date back', returnedToCustomerDate: 'date returned',
};
/**
 * Before a job edit: read the job as the user. Every field already as typed (a repeat
 * after a lost answer): done. A field somebody changed since the phone saw it: refused
 * by name, so the other person's change is never lost without a word.
 */
export async function serviceJobEditPrecheck(request: PcRequest, read: (path: string) => Promise<any>):
  Promise<{ done?: Record<string, unknown>; refuse?: { code: string; message: string } }> {
  const { id: jobId, fields, was } = request.jobEdit!;
  const current = await read(`/service-jobs/${encodeURIComponent(jobId)}`) as { id: string; jobNumber: string; status: ServiceJobStatus } & Record<string, unknown>;
  const plain = (key: string, value: unknown) => (value === null || value === undefined || value === '' ? '' : key.endsWith('Price') ? Number(value).toFixed(2) : String(value).trim());
  const keys = Object.keys(fields) as (keyof ServiceJobEdit)[];
  if (keys.every((key) => plain(key, current[key]) === plain(key, fields[key]))) return { done: { id: current.id, jobNumber: current.jobNumber, status: current.status, alreadyDone: true } };
  const clashes = keys.filter((key) => key in was && plain(key, current[key]) !== plain(key, was[key]) && plain(key, current[key]) !== plain(key, fields[key]));
  if (!clashes.length) return {};
  return { refuse: { code: 'SERVICE_JOB_CHANGED', message: `Job ${current.jobNumber} was changed on the shop PC meanwhile (${clashes.map((key) => EDIT_WORDS[key]).join(', ')}). Nothing was saved. Check it and try again.` } };
}

const DECISION_WORDS = { APPROVED: 'approved', REJECTED: 'rejected' } as const;
/**
 * Before an approval move on a return request or an accountant's posted return:
 * read it as the user. Already where the move would put it: done. Decided the
 * other way since the phone last looked: refused. Who may decide, the return
 * window and every other rule stay in the PC's routes.
 */
export async function salesReturnPrecheck(request: PcRequest, read: (path: string) => Promise<any>):
  Promise<{ done?: Record<string, unknown>; refuse?: { code: string; message: string } }> {
  const move = request.salesReturn!;
  if (move.move === 'approve' || move.move === 'reject') {
    // The PC lists requests (no read by id); an admin sees every request in the branch.
    const rows = await read('/sales-returns/requests') as { id: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; orderNumber: string;
      decidedByName: string | null; salesReturn: { id: string; returnNumber: string } | null }[];
    const current = rows.find((row) => row.id === move.id);
    if (!current || current.status === 'PENDING') return {};
    const target = move.move === 'approve' ? 'APPROVED' : 'REJECTED';
    if (current.status === target) return { done: { id: current.id, status: current.status, orderNumber: current.orderNumber, alreadyDone: true,
      ...(current.salesReturn ? { returnId: current.salesReturn.id, returnNumber: current.salesReturn.returnNumber } : {}) } };
    return { refuse: { code: 'RETURN_REQUEST_DECIDED', message: `This return for ${current.orderNumber} was already ${DECISION_WORDS[current.status]}${current.decidedByName ? ` by ${current.decidedByName}` : ''} on the shop PC.` } };
  }
  const current = await read(`/sales-returns/${encodeURIComponent(move.id)}`) as { id: string; returnNumber: string; reviewStatus: string;
    reversal: { id: string; returnNumber: string } | null };
  if (move.move === 'reviewed') return current.reviewStatus === 'REVIEWED' ? { done: { id: current.id, returnNumber: current.returnNumber, reviewStatus: current.reviewStatus, alreadyDone: true } } : {};
  return current.reversal ? { done: { id: current.reversal.id, returnNumber: current.reversal.returnNumber, reversesReturnId: current.id, alreadyDone: true } } : {};
}

type PcTransfer = { id: string; number: string; status: 'DRAFT' | 'SENT' | 'RECEIVED' | 'CANCELLED';
  items: { id: string; receivedQuantity: number | null; shortQuantity: number | null }[] };
const TRANSFER_WORDS = { DRAFT: 'still a draft', SENT: 'already sent', RECEIVED: 'already received', CANCELLED: 'cancelled' } as const;
/**
 * Before a transfer move: read it as the user. Already where the move would put it
 * (a repeat after a lost answer): done. Moved on since the phone saw it: refused,
 * so nothing moves twice. Stock, access and admin rules stay in the PC's routes.
 */
export async function transferPrecheck(request: PcRequest, read: (path: string) => Promise<any>):
  Promise<{ done?: Record<string, unknown>; refuse?: { code: string; message: string } }> {
  const move = request.transfer!;
  const current = await read(`/inventory/transfers/${encodeURIComponent(move.id)}`) as PcTransfer;
  const done = { done: { id: current.id, number: current.number, status: current.status, alreadyDone: true } };
  const stale = { refuse: { code: 'TRANSFER_STATUS_CHANGED', message: `Transfer ${current.number} is ${TRANSFER_WORDS[current.status]} on the shop PC. Check it and try again.` } };
  if (move.move === 'send') return current.status === 'DRAFT' ? {} : current.status === 'SENT' || current.status === 'RECEIVED' ? done : stale;
  if (move.move === 'cancel') return current.status === 'CANCELLED' ? done : current.status === move.from ? {} : stale;
  if (current.status === 'SENT') return {};
  // Received already: the same counts are a repeat, different ones are a second, stale receipt.
  const same = current.status === 'RECEIVED' && move.lines!.length === current.items.length && move.lines!.every((line) =>
    current.items.some((item) => item.id === line.lineId && item.receivedQuantity === line.receivedQuantity && item.shortQuantity === line.shortQuantity));
  return same ? done : stale;
}

type WarrantyJob = { id: string; jobNumber: string; status: string; serialNumber?: string | null; warrantyStatus: string; warrantyProvider: string | null;
  warrantyExpiresAt: string | null; serviceCreatedDate: string; customer: { id: string; name: string }; product: { id: string; name: string; model: string } | null;
  manualProductName: string | null };
type SaleOrder = { id: string; orderNumber: string; orderDate: string; status?: string; items?: { productId: string | null; quantity: string | number }[] };
/**
 * Warranty on the phone: the PC keeps warranty decisions on service jobs (status,
 * provider, expiry), so the lookup reads the product's jobs (`/products/:id/service-jobs`)
 * or the jobs with this serial, and, for a known customer, when they bought the
 * product (their own sales orders). Only these few facts go back; no sale amounts.
 */
export async function readWarranty(input: z.infer<typeof warrantyLookup>, read: (path: string) => Promise<any>) {
  const jobs: WarrantyJob[] = [];
  if (input.productId) jobs.push(...await read(`/products/${encodeURIComponent(input.productId)}/service-jobs?pageSize=20`) as WarrantyJob[]);
  if (input.serialNumber) {
    const found = await read(`/service-jobs?${new URLSearchParams({ search: input.serialNumber, status: 'OPEN,CLOSED', pageSize: '50' })}`) as WarrantyJob[];
    const serial = input.serialNumber.toLowerCase();
    for (const job of found) if (job.serialNumber?.toLowerCase() === serial && !jobs.some((known) => known.id === job.id)) jobs.push(job);
  }
  jobs.sort((a, b) => b.serviceCreatedDate.localeCompare(a.serviceCreatedDate) || b.jobNumber.localeCompare(a.jobNumber));
  const purchases: { orderNumber: string; orderDate: string; quantity: string }[] = [];
  const productId = input.productId ?? jobs.find((job) => job.product)?.product?.id;
  if (input.customerId && productId) {
    const orders = await read(`/customers/${encodeURIComponent(input.customerId)}/sales-orders?pageSize=100`) as SaleOrder[];
    for (const order of orders) {
      if (order.status === 'CANCELLED') continue;
      const quantity = (order.items ?? []).filter((item) => item.productId === productId).reduce((sum, item) => sum + Number(item.quantity), 0);
      if (quantity > 0) purchases.push({ orderNumber: order.orderNumber, orderDate: String(order.orderDate).slice(0, 10), quantity: String(quantity) });
    }
    purchases.sort((a, b) => b.orderDate.localeCompare(a.orderDate));
  }
  return {
    productId: productId ?? null, serialNumber: input.serialNumber ?? null,
    jobs: jobs.slice(0, 20).map((job) => ({ id: job.id, jobNumber: job.jobNumber, status: job.status, serialNumber: job.serialNumber ?? null,
      warrantyStatus: job.warrantyStatus, warrantyProvider: job.warrantyProvider, warrantyExpiresAt: job.warrantyExpiresAt,
      serviceCreatedDate: job.serviceCreatedDate, customerName: job.customer.name,
      device: job.product ? [job.product.name, job.product.model].filter(Boolean).join(' ') : job.manualProductName })),
    purchases: purchases.slice(0, 5),
  };
}

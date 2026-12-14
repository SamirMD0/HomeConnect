import jwt from 'jsonwebtoken';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../../lib/prisma';
import { requireSecretEnv } from '../../../lib/env';
import { WorkerRelay, CycleExpired } from './relay-client';
import { pcRead,PcReadError } from './pc-read';
import { readReport,reportDefinition,REPORT_LIMIT } from './report-read';
import { getBusinessTimezone, timestampToBusinessDate, todayInBusinessTimezone } from '../../financial/domain/business-date';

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
  remember: (action: ClaimedAction, outcome: Outcome) => prisma.$transaction(tx => tx.syncAppliedAction.upsert({
    where: { actionId: action.id }, create: { actionId: action.id, type: action.type, ...outcome }, update: {},
  })),
};
export type ActionDependencies = typeof defaults;
const supported = new Set(['customer_payment.create', 'sales_order.create', 'supplier_payment.create', 'supplier_bill.upload','report.request',
  'stock_movement.create', 'stock_receiving.create', 'supplier_purchase.create', 'prepaid.create',
  'supplier_bill.link', 'supplier_bill.delete', 'supplier_bill.replace',
  'treasury_handover.create', 'treasury_handover.confirm', 'treasury_handover.reject', 'expense.create', 'expense.photo',
  'cheque.receive', 'cheque.photo', 'cheque.deposit', 'cheque.clear', 'cheque.bounce']);
// PC record ids are UUID-shaped but not always RFC 4122 (see relay/inputs.ts).
const id = z.guid();
const object = z.record(z.string(), z.unknown());
// Funds box (M1). The PC's treasury routes keep every rule; these only shape the request.
// The action id is the PC's requestId, so a repeated action never moves money twice.
const money = z.string().trim().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/);
const text = (max: number) => z.string().trim().min(1).max(max);
const handoverCreate = z.object({ fromBoxId: id, toBoxId: id, amount: money, reason: text(1000).optional() }).strict();
const handoverDecision = z.object({ voucherId: id }).strict();
const handoverReject = z.object({ voucherId: id, reason: text(1000) }).strict();
const expenseCreate = z.object({ categoryId: id, boxId: id, amount: money, currency: z.enum(['USD', 'LBP']), note: text(1000),
  payee: text(160).optional(), reference: text(160).optional() }).strict();
/** A follow-up: the receipt photo of an expense queued earlier by its action id. */
const expensePhoto = z.object({ expenseActionId: id }).strict();
// Cheques (M2). A customer cheque goes in through the same routes the desktop
// uses for a cheque payment: a debt or plan payment, or a customer advance.
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const chequeDetails = z.object({ number: text(100), bankName: text(160), partyName: text(160), issueDate: day, dueDate: day }).strict();
const chequeReceive = z.discriminatedUnion('target', [
  z.object({ target: z.enum(['DEBT', 'INSTALLMENT_PLAN']), targetId: id, customerId: id, amount: money, currency: z.enum(['USD', 'LBP']),
    cheque: chequeDetails, note: text(1000).optional() }).strict(),
  z.object({ target: z.literal('ADVANCE'), customerId: id, amount: money, currency: z.enum(['USD', 'LBP']),
    cheque: chequeDetails, note: text(1000).optional() }).strict(),
]);
/** A follow-up: one side's photo of a cheque taken earlier, by the cheque.receive action id. */
const chequePhoto = z.object({ chequeActionId: id, side: z.enum(['front', 'back']) }).strict();
const chequeDeposit = z.object({ chequeId: id, bankBoxId: id }).strict();
const chequeClear = z.object({ chequeId: id }).strict();
const chequeBounce = z.object({ chequeId: id, reason: text(1000) }).strict();
/** Photo follow-ups: the payload field naming the parent action, and the parent's type. */
const FOLLOW_UPS: Record<string, { parentField: string; parentType: string; parent: string; photo: string; exists: string }> = {
  'expense.photo': { parentField: 'expenseActionId', parentType: 'expense.create', parent: 'expense', photo: 'receipt', exists: 'EXPENSE_PHOTO_EXISTS' },
  'cheque.photo': { parentField: 'chequeActionId', parentType: 'cheque.receive', parent: 'cheque', photo: 'cheque', exists: 'CHEQUE_PHOTO_EXISTS' },
};
const isFollowUp = (type: string) => type in FOLLOW_UPS;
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
  path: string; body: unknown; method?: 'POST' | 'PATCH' | 'DELETE';
  /** The action's photo is the body: a new bill page (upload) or a retaken one (replace). */
  bill?: { billGroupId?: string; upload: boolean };
  /** After a purchase from a bill: attach that bill to the new purchase. */
  linkBillId?: string;
};
/** Money moves that carry the day the staff recorded them, not the day the PC applies them. */
const DATED_ACTIONS = new Set(['treasury_handover.create', 'expense.create', 'cheque.receive', 'cheque.deposit', 'cheque.clear', 'cheque.bounce']);
/** The business day the phone recorded the action on; today if unknown, and never a future day. */
export function recordedBusinessDate(action: Pick<ClaimedAction, 'createdAt'>, today = todayInBusinessTimezone()) {
  const at = action.createdAt ? new Date(action.createdAt) : null;
  if (!at || !Number.isFinite(at.getTime())) return today;
  const day = timestampToBusinessDate(getBusinessTimezone(), at);
  return day > today ? today : day;
}
/** Customer payments: the PC refuses staff payments dated other than today. */
const STAFF_TODAY_ACTIONS = new Set(['cheque.receive', 'customer_payment.create']);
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
    case 'cheque.receive': {
      const input = chequeReceive.parse(action.payload);
      const date = businessDate ?? todayInBusinessTimezone();
      if (input.target === 'ADVANCE') {
        return { path: `/treasury/customers/${input.customerId}/advances`, body: { amount: input.amount, currency: input.currency,
          businessDate: date, paymentMethod: 'CHECK', cheque: input.cheque, ...(input.note ? { note: input.note } : {}), requestId: action.id } };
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
  }
  const payload = object.parse(action.payload);
  const body: Record<string, unknown> = { ...payload, idempotencyKey: action.id };
  switch (action.type) {
    case 'sales_order.create': return { path: '/sales-orders', body };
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
  for (const key of ['id', 'number', 'orderNumber', 'referenceNumber', 'supplierId', 'customerId', 'currency', 'totalAmount', 'amount', 'transactionDate', 'status', 'billGroupId']) {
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
      else if(action.attempts>=5)await report({status:'failed',result:{reason:'PC_ERROR'}});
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
      await remember({ status: 'refused', result: { code: 'PARENT_NOT_APPLIED', message: `The ${followUp.parent} for this ${followUp.photo} photo never reached the shop PC.` } }); return;
    }
    if (previous && (previous.type !== followUp.parentType || previous.status !== 'applied')) {
      await remember({ status: 'refused', result: { code: 'PARENT_REFUSED', message: `The shop PC refused the ${followUp.parent}, so its ${followUp.photo} photo was not attached.` } }); return;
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
      await remember({ status: 'refused', result: { code: 'INVALID_PHOTO', message: `The ${followUp?.photo ?? 'bill'} photo format or size is invalid.` } }); return;
    }
    headers['Content-Type'] = blob.mime;
    if (request.bill.upload) headers['X-Receipt-Id'] = action.id;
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
    if (businessDate && businessDate !== today && response!.status === 409 && data?.error?.code === 'TREASURY_DATE_CLOSED') {
      // That day is closed now: post on today, as the PC itself does for a late confirm.
      request = actionRequest(action, parentResult, today);
      body = JSON.stringify(request.body);
      await send();
    }
  } catch {
    if (action.attempts >= 5) await report({ status: 'failed', result: { reason: 'PC_ERROR' } });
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
      }catch(error){if(error instanceof CycleExpired)throw error;if(action.attempts>=5)await report({status:'failed',result:{reason:'PC_ERROR'}});return;}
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
  } else if (action.attempts >= 5) await report({ status: 'failed', result: { reason: 'PC_ERROR' } });
}

export async function applyClaimedActions(relay: Pick<WorkerRelay, 'request'>, deadline: number, deps = defaults) {
  const claimed: ClaimedAction[] = await relay.request('/outbox/claim', { limit: 20 });
  // A follow-up and its parent can reach the relay in either order (same-millisecond
  // phone rows), so follow-ups go last and find their parent already applied.
  const actions = [...claimed.filter((a) => !isFollowUp(a.type)), ...claimed.filter((a) => isFollowUp(a.type))];
  for (const action of actions) {
    if (Date.now() >= deadline) break;
    await applyAction(action, relay, deadline, deps);
  }
}

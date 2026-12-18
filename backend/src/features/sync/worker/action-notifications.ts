import type { Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { NotificationsService } from '../../notifications/notifications.service';
import { customerPaidTitle, customerRoute } from '../../notifications/payment-words';

/** What the phone user did, as the bell says it. Lookups and photo follow-ups stay quiet. */
const ACTION_LABELS: Record<string, string> = {
  'sales_order.create': 'Sale',
  'sales_order.new_sale': 'Sale',
  'customer_payment.create': 'Customer payment',
  'supplier_payment.create': 'Supplier payment',
  'supplier_bill.upload': 'Supplier bill photo',
  'stock_movement.create': 'Stock change',
  'stock_receiving.create': 'Stock receiving',
  'supplier_purchase.create': 'Supplier purchase',
  'prepaid.create': 'Prepaid purchase',
  'supplier_bill.link': 'Bill link',
  'supplier_bill.delete': 'Bill removal',
  'supplier_bill.replace': 'Bill replacement',
  'treasury_handover.create': 'Cash handover',
  'treasury_handover.confirm': 'Handover confirmation',
  'treasury_handover.reject': 'Handover rejection',
  'expense.create': 'Expense',
  'cheque.receive': 'Cheque',
  'cheque.deposit': 'Cheque deposit',
  'cheque.clear': 'Cheque clearing',
  'cheque.bounce': 'Bounced cheque',
  'service_job.create': 'New repair job',
  'service_job.status': 'Repair status change',
  'service_job.update': 'Repair job update',
  'service_job.cancel': 'Repair cancellation',
  'service_job.reopen': 'Repair reopening',
  'stock_transfer.create': 'Stock transfer',
  'stock_transfer.send': 'Transfer sending',
  'stock_transfer.receive': 'Transfer receiving',
  'stock_transfer.cancel': 'Transfer cancellation',
  'product.create': 'New product',
  'product.update': 'Product change',
  'product.pricing': 'Price change',
  'sales_return.create': 'Return',
  'sales_return.review': 'Return decision',
  'sales_return.reverse': 'Return reversal',
  'print_job.create': 'Print request',
  'customer.create': 'New customer',
  'stock_exception.report': 'Stock report', 'stock_exception.status': 'Not sellable update', 'stock_exception.close': 'Missing entry close',
};

export const notifiesAction = (type: string) => type in ACTION_LABELS;

function refusalText(result: unknown): string | null {
  if (!result || typeof result !== 'object') return null;
  const value = result as { message?: unknown; code?: unknown; reason?: unknown };
  if (typeof value.message === 'string' && value.message.trim()) return value.message.split(' / ')[0]!.trim();
  if (value.reason === 'PC_ERROR') return 'The shop PC could not apply it after several tries. Check it on the PC before trying again.';
  if (value.reason === 'USER_INACTIVE') return 'This account is no longer active on the shop PC.';
  if (value.reason === 'UNSUPPORTED_ACTION') return 'The shop PC needs an update for this action.';
  return typeof value.code === 'string' ? value.code.replaceAll('_', ' ').toLowerCase() : null;
}

/**
 * The phone user hears what the PC did with their action: received and applied,
 * refused (with the PC's reason), or failed. One per action and outcome; the
 * entity id is the phone's own action id, so the phone links it to its outbox row.
 */
export async function notifyAction(db: Prisma.TransactionClient | typeof prisma,
  action: { id: string; type: string; userId: string; branchId: string }, status: string, result: unknown) {
  const label = ACTION_LABELS[action.type];
  if (!label) return;
  const kind = status === 'applied' ? 'ACTION_APPLIED' : status === 'refused' ? 'ACTION_REFUSED' : 'ACTION_FAILED';
  const paid = status === 'applied' && PAYMENT_ACTIONS.has(action.type) ? await paymentFor(db, action.id) : null;
  await NotificationsService.notify(db, [action.userId], {
    kind,
    title: paid ? paid.title : status === 'applied' ? `${label}: received on the PC` : status === 'refused' ? `${label}: refused by the PC` : `${label}: failed on the PC`,
    body: paid ? 'Received on the PC' : status === 'applied' ? null : refusalText(result),
    // A payment names the customer and opens their profile; other actions open the phone's own action.
    ...(paid ? { amount: paid.amount, currency: paid.currency, route: paid.route } : {}),
    branchId: action.branchId, entityType: 'phone_action', entityId: action.id,
    dedupeKey: `action:${action.id}:${status}`,
  });
}

/** Phone actions that record a customer payment; the worker sends the action id as its idempotency key. */
const PAYMENT_ACTIONS = new Set(['customer_payment.create', 'cheque.receive']);

async function paymentFor(db: Prisma.TransactionClient | typeof prisma, actionId: string) {
  const payment = await db.payment.findFirst({ where: { idempotencyKey: actionId },
    select: { totalAmount: true, currency: true, customerId: true, customer: { select: { name: true } }, branch: { select: { name: true } } } });
  if (!payment) return null;
  return {
    title: customerPaidTitle({ customerName: payment.customer?.name, amount: payment.totalAmount, currency: payment.currency, branchName: payment.branch?.name }),
    amount: payment.totalAmount.toFixed(2), currency: payment.currency,
    route: payment.customerId ? customerRoute(payment.customerId) : null,
  };
}

import type { Prisma } from '@prisma/client';
import type { prisma } from '../../lib/prisma';
import { customerPaidTitle, customerRoute } from './payment-words';

type Db = Prisma.TransactionClient | typeof prisma;
type Rec = Record<string, unknown>;

/**
 * What a phone action's notification says and opens. One resolver for the worker (a new
 * notification), and for rows stored before this existed (no route, generic title).
 * Only names and numbers staff can already see: never a cost, a margin or a balance.
 */
export interface ActionLink {
  title: string;
  route: string | null;
  amount?: string;
  currency?: string;
  /** The title names the record; only an applied action rewrites a stored generic title. */
  named: boolean;
}

/** What the phone user did, as the bell says it. Lookups and photo follow-ups stay quiet. */
export const ACTION_LABELS: Record<string, string> = {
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
  'deposit.create': 'Deposit', 'deposit.use': 'Deposit on invoice', 'deposit.release': 'Deposit removed from invoice',
  'deposit.cancel': 'Deposit refund', 'deposit.cancel_old': 'Deposit refund',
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
  'warehouse.move': 'Warehouse move',
};

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
const rec = (value: unknown): Rec => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : {});
const productRoute = (id: string) => `/products?product=${id}`;
const exceptionRoute = (id: string) => `/inventory/stock-exceptions?entry=${id}`;

/** Small, cached reads for one pass (a notification, or one list of up to 50). A missing record is null. */
export function actionLookups(db: Db) {
  const cache = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, load: () => Promise<T>) => {
    if (!cache.has(key)) cache.set(key, load());
    return cache.get(key) as Promise<T>;
  };
  return {
    customer: (id: string) => once(`c:${id}`, () => db.customer.findUnique({ where: { id }, select: { name: true } })),
    job: (id: string) => once(`j:${id}`, () => db.serviceJob.findUnique({ where: { id }, select: { jobNumber: true, customerId: true, customer: { select: { name: true } } } })),
    order: (id: string) => once(`o:${id}`, () => db.salesOrder.findUnique({ where: { id }, select: { orderNumber: true, customerId: true, customer: { select: { name: true } } } })),
    supplier: (id: string) => once(`s:${id}`, () => db.supplier.findUnique({ where: { id }, select: { name: true } })),
    product: (id: string) => once(`p:${id}`, () => db.product.findUnique({ where: { id }, select: { name: true } })),
    transfer: (id: string) => once(`t:${id}`, () => db.stockTransfer.findUnique({ where: { id }, select: { number: true } })),
    salesReturn: (id: string) => once(`r:${id}`, () => db.salesReturn.findUnique({ where: { id }, select: { returnNumber: true } })),
    /** The payment a phone action recorded: its action id is the key, or `customer-advance:` plus it for a cheque taken as an advance. */
    payment: (actionId: string, paymentId: string | null) => once(`pay:${actionId}`, () => db.payment.findFirst({
      where: { OR: [{ idempotencyKey: { in: [actionId, `customer-advance:${actionId}`] } }, ...(paymentId ? [{ id: paymentId }] : [])] },
      select: { totalAmount: true, currency: true, customerId: true, customer: { select: { name: true } }, branch: { select: { name: true } } } })),
  };
}
export type ActionLookups = ReturnType<typeof actionLookups>;

/** The page of a module when no single record can be named. */
const LIST_ROUTES: Record<string, string> = {
  customer: '/customers', service_job: '/service', sales_order: '/sales-orders', customer_payment: '/ledger?view=payments',
  supplier_payment: '/suppliers', supplier_purchase: '/suppliers', supplier_bill: '/suppliers', prepaid: '/prepaid', deposit: '/prepaid',
  stock_transfer: '/inventory/transfers', stock_receiving: '/inventory/receiving', stock_exception: '/inventory/stock-exceptions',
  expense: '/treasury/expenses', cheque: '/treasury/cheques', treasury_handover: '/treasury?tab=handovers', print_job: '/print-requests',
  sales_return: '/sales-returns', product: '/products', stock_movement: '/inventory',
};
const family = (type: string) => type.split('.')[0]!;

/**
 * The record a not-applied action points at, from its payload only (no lookups): a refused repair
 * move opens that repair. Else the module's page, never a wrong record.
 */
function payloadRoute(type: string, payload: Rec): string | null {
  const id = (key: string) => text(payload[key]);
  switch (type) {
    case 'service_job.status': case 'service_job.update': case 'service_job.cancel': case 'service_job.reopen':
      return id('serviceJobId') ? `/service/${id('serviceJobId')}` : null;
    case 'deposit.create': case 'deposit.use': case 'deposit.release': case 'deposit.cancel': case 'deposit.cancel_old':
    case 'cheque.receive': case 'prepaid.create': return id('customerId') ? customerRoute(id('customerId')!) : null;
    case 'supplier_payment.create': case 'supplier_purchase.create': case 'supplier_bill.upload':
      return id('supplierId') ? `/suppliers/${id('supplierId')}` : null;
    case 'product.update': case 'product.pricing': case 'stock_movement.create': case 'warehouse.move': return id('productId') ? productRoute(id('productId')!) : null;
    case 'stock_transfer.receive': case 'stock_transfer.cancel': case 'stock_transfer.send':
      return id('transferId') ? `/inventory/transfers/${id('transferId')}` : null;
    case 'stock_exception.status': case 'stock_exception.close': return id('exceptionId') ? exceptionRoute(id('exceptionId')!) : null;
    case 'sales_return.reverse': return id('salesReturnId') ? `/sales-returns/${id('salesReturnId')}` : null;
    case 'sales_return.create': return id('salesOrderId') ? `/sales-orders/${id('salesOrderId')}` : null;
    case 'sales_order.create': case 'sales_order.new_sale': return id('customerId') ? customerRoute(id('customerId')!) : null;
    default: return null;
  }
}

/** The name a refused action's payload carries ("New customer Ahmad"), when it carries one. */
function payloadName(type: string, payload: Rec): string | null {
  if (type === 'customer.create' || type === 'product.create') return text(payload.name);
  if (type === 'service_job.create') return text(payload.manualProductName);
  return null;
}

/**
 * Title and page for one action. `payload` is only known to the worker; a stored row has the
 * action's type and result only. Never throws for a missing record. A database error is not
 * caught: inside a transaction Postgres has already aborted it, so hiding it would hide a real fault.
 */
export async function resolveActionLink(db: Db, lookups: ActionLookups, action: { id: string; type: string },
  status: string, result: unknown, payloadValue?: unknown): Promise<ActionLink> {
  const label = ACTION_LABELS[action.type] ?? 'Phone action';
  const payload = rec(payloadValue);
  const out = rec(result);
  const generic = status === 'applied' ? `${label}: received on the PC` : status === 'refused' ? `${label}: refused by the PC` : `${label}: failed on the PC`;
  const list = LIST_ROUTES[family(action.type)] ?? null;

  if (status !== 'applied') {
    const name = payloadName(action.type, payload);
    const outcome = status === 'refused' ? 'refused by the PC' : 'failed on the PC';
    const title = name ? `${label} ${name}: ${outcome}` : generic;
    return { title, route: payloadRoute(action.type, payload) ?? list, named: Boolean(name) };
  }

  const resultId = text(out.id);
  const named = (title: string, route: string | null, extra: Partial<ActionLink> = {}): ActionLink => ({ title, route: route ?? list, named: true, ...extra });
  const plain = (route: string | null): ActionLink => ({ title: generic, route: route ?? list, named: false });
  const customerName = async (customerId: string | null) => (customerId ? (await lookups.customer(customerId))?.name?.trim() || null : null);
  const withWho = (head: string, who: string | null) => (who ? `${head} · ${who}` : head);

  switch (action.type) {
    case 'customer.create': {
      const name = text(out.name) ?? (resultId ? await customerName(resultId) : null) ?? text(payload.name);
      const route = resultId ? customerRoute(resultId) : null;
      if (!name) return plain(route);
      return named(`${out.matched === true ? 'Existing customer' : 'New customer'}: ${name}`, route);
    }
    case 'service_job.create': case 'service_job.status': case 'service_job.update': case 'service_job.cancel': case 'service_job.reopen': {
      const jobId = text(payload.serviceJobId) ?? resultId;
      const job = jobId ? await lookups.job(jobId) : null;
      const number = job?.jobNumber ?? text(out.jobNumber);
      const route = jobId ? `/service/${jobId}` : null;
      if (!number) return plain(route);
      const who = job?.customer?.name?.trim() ?? null;
      const head = action.type === 'service_job.create' ? `New repair ${number}` : `${label} · repair ${number}`;
      return named(withWho(head, who), route);
    }
    case 'customer_payment.create': case 'cheque.receive': {
      const payment = await lookups.payment(action.id, text(out.paymentId));
      if (!payment) return plain(text(payload.customerId) ? customerRoute(text(payload.customerId)!) : null);
      return { title: customerPaidTitle({ customerName: payment.customer?.name, amount: payment.totalAmount, currency: payment.currency, branchName: payment.branch?.name }),
        amount: payment.totalAmount.toFixed(2), currency: payment.currency, named: true,
        route: payment.customerId ? customerRoute(payment.customerId) : list };
    }
    case 'sales_order.create': case 'sales_order.new_sale': {
      const order = resultId ? await lookups.order(resultId) : null;
      if (!order) return plain(null);
      return named(withWho(`Sale ${order.orderNumber}`, order.customer?.name?.trim() ?? null), `/sales-orders/${resultId}`);
    }
    case 'deposit.create': case 'deposit.use': case 'deposit.release': case 'deposit.cancel': case 'deposit.cancel_old':
    case 'prepaid.create': {
      const customerId = text(out.customerId) ?? text(payload.customerId);
      const who = await customerName(customerId);
      return who ? named(`${label} · ${who}`, customerRoute(customerId!)) : plain(customerId ? customerRoute(customerId) : null);
    }
    case 'supplier_payment.create': case 'supplier_purchase.create': case 'supplier_bill.upload': case 'supplier_bill.link':
    case 'supplier_bill.delete': case 'supplier_bill.replace': {
      const supplierId = text(out.supplierId) ?? text(payload.supplierId);
      const supplier = supplierId ? await lookups.supplier(supplierId) : null;
      const route = supplierId ? `/suppliers/${supplierId}` : null;
      return supplier ? named(`${label} · ${supplier.name.trim()}`, route) : plain(route);
    }
    case 'stock_transfer.create': case 'stock_transfer.send': case 'stock_transfer.receive': case 'stock_transfer.cancel': {
      const transferId = text(payload.transferId) ?? resultId;
      const transfer = transferId ? await lookups.transfer(transferId) : null;
      const route = transfer && transferId ? `/inventory/transfers/${transferId}` : null;
      return transfer ? named(`${label} ${transfer.number}`, route) : plain(route);
    }
    case 'stock_receiving.create': return plain(resultId ? `/inventory/receiving/${resultId}` : null);
    case 'stock_exception.report': case 'stock_exception.status': case 'stock_exception.close': {
      const exceptionId = text(payload.exceptionId) ?? resultId;
      return plain(exceptionId ? exceptionRoute(exceptionId) : null);
    }
    case 'sales_return.create': {
      if (out.outcome === 'REQUESTED') return plain('/sales-returns');
      const returnId = text(out.returnId);
      const number = text(out.returnNumber) ?? (returnId ? (await lookups.salesReturn(returnId))?.returnNumber ?? null : null);
      return number ? named(`Return ${number}`, returnId ? `/sales-returns/${returnId}` : null) : plain(returnId ? `/sales-returns/${returnId}` : null);
    }
    case 'sales_return.reverse': return plain(text(payload.salesReturnId) ? `/sales-returns/${text(payload.salesReturnId)}` : null);
    case 'sales_return.review': return plain(text(payload.salesReturnId) ? `/sales-returns/${text(payload.salesReturnId)}` : null);
    case 'product.create': case 'product.update': case 'product.pricing': case 'stock_movement.create': case 'warehouse.move': {
      // A stock move keeps the product in productId (its id is the movement's); a product action's result id is the product.
      const productId = action.type === 'stock_movement.create' || action.type === 'warehouse.move' ? text(out.productId) ?? text(payload.productId)
        : text(payload.productId) ?? resultId;
      const product = productId ? await lookups.product(productId) : null;
      const route = productId ? productRoute(productId) : null;
      return product ? named(`${label} · ${product.name.trim()}`, route) : plain(route);
    }
    default: return plain(null);
  }
}

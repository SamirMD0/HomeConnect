import { Currency, Prisma, type SalesOrder } from '@prisma/client';
import { AppError, NotFoundError, ValidationError } from '../../../lib/errors';
import { todayInBusinessTimezone, businessDateToPrisma } from '../../financial/domain/business-date';
import { currencyScale, moneyToApiString } from '../../financial/domain/money';
import { summarizeAdvances } from '../../financial/domain/settlement-credits';
import { ExchangeRatesService } from '../../financial/exchange-rates/exchange-rates.service';
import { PaymentsService } from '../../financial/payments/payments.service';
import { isOpenSalesOrderStatus } from '../../sales/domain/sales-order-status';
import { advanceHeld, advanceInclude, applyCustomerAdvance, saleTargets, uuidFrom, type LoadedAdvance } from '../customer-advances';
import { treasuryActor, treasuryAdmin, treasuryConcurrent, type TreasuryTx } from '../treasury-policy';

const CHOOSE_INVOICE = 'Choose an undelivered invoice of this customer with a balance / اختر فاتورة غير مسلّمة لهذا الزبون وعليها رصيد';
/** 400, not 409: the whole sale is rolled back, and the phone locks a sale after a 409 because it may have been saved. */
const saleDepositChanged = () => new AppError('A deposit chosen for this sale changed, so the sale was not saved. Check the amounts, then save again. / تغيّر عربون مختار لهذا البيع فلم يُحفظ البيع. راجع المبالغ ثم احفظ من جديد.', 400, 'DEPOSIT_CHANGED');
export type ReleasedDeposit = { advanceId: string; amount: string; currency: Currency };

/** What an order still owes: a draft's own balance, or what is left on the debt or plan a confirmed one made. */
export async function orderBalance(tx: TreasuryTx, order: SalesOrder) {
  if (order.fulfillmentStatus === 'DRAFT') return order.remainingAmount;
  if (!order.customerId || (!order.debtId && !order.installmentPlanId)) return new Prisma.Decimal(0);
  const targets = await saleTargets(tx, { salesOrderId: order.id, customerId: order.customerId, branchId: order.branchId });
  return targets.filter(target => !target.cancelled && target.remaining.gt(0)).reduce((sum, target) => sum.plus(target.remaining), new Prisma.Decimal(0));
}

/** Uses one deposit on a confirmed order: the smaller of what it holds and what the order owes. */
async function applyToOrder(tx: TreasuryTx, advance: LoadedAdvance, order: SalesOrder, userId: string, requestId?: string) {
  const none = new Prisma.Decimal(0), held = advanceHeld(advance), balance = await orderBalance(tx, order);
  if (advance.payment?.voidedAt || held.lte(0) || balance.lte(0)) return none;
  let worth = held;
  if (advance.currency !== order.currency) {
    const rate = await ExchangeRatesService.snapshotFor(Currency.LBP, businessDateToPrisma(todayInBusinessTimezone()), tx);
    // Rounded down, so converting back never asks for more than the deposit holds.
    worth = (order.currency === Currency.USD ? held.div(rate) : held.mul(rate)).toDecimalPlaces(currencyScale(order.currency), Prisma.Decimal.ROUND_DOWN);
    const back = order.currency === Currency.USD ? Prisma.Decimal.min(worth, balance).mul(rate) : Prisma.Decimal.min(worth, balance).div(rate);
    if (back.toDecimalPlaces(currencyScale(advance.currency), Prisma.Decimal.ROUND_HALF_UP).lte(0)) return none;
  }
  const amount = Prisma.Decimal.min(worth, balance);
  if (amount.lte(0)) return none;
  await applyCustomerAdvance(tx, { advanceId: advance.id, customerId: advance.customerId, branchId: advance.branchId, userId, salesOrderId: order.id,
    amount: moneyToApiString(amount, order.currency), requestId: requestId ?? uuidFrom({ advanceId: advance.id, salesOrderId: order.id, version: advance.version }) });
  return amount;
}

/** Applies every deposit reserved for the order, oldest first, up to its balance. Returns the amount applied in order currency. */
export async function applyReservedDeposits(tx: TreasuryTx, input: { salesOrderId: string; userId: string }): Promise<Prisma.Decimal> {
  const order = await tx.salesOrder.findUnique({ where: { id: input.salesOrderId } });
  if (!order) throw new NotFoundError('Sales order not found');
  let applied = new Prisma.Decimal(0);
  if (order.fulfillmentStatus === 'DRAFT' || order.fulfillmentStatus === 'CANCELLED') return applied;
  const advances = await tx.customerAdvance.findMany({ where: { salesOrderId: order.id, OR: [{ paymentId: null }, { payment: { voidedAt: null } }] },
    include: advanceInclude, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  for (const advance of advances) applied = applied.plus(await applyToOrder(tx, advance, order, input.userId));
  return applied;
}

/** Money still held on the deposits reserved for an order, in USD at their own saved rates. */
export async function reservedDepositsUsd(tx: TreasuryTx, salesOrderId: string): Promise<Prisma.Decimal> {
  return new Prisma.Decimal(summarizeAdvances(await tx.customerAdvance.findMany({ where: { salesOrderId }, include: advanceInclude })).heldUsd);
}

/** The order a deposit may be reserved for, or a clear refusal. */
export async function depositOrder(tx: TreasuryTx, input: { salesOrderId: string; customerId: string; branchId: string }): Promise<SalesOrder> {
  const order = await tx.salesOrder.findFirst({ where: { id: input.salesOrderId, customerId: input.customerId, branchId: input.branchId } });
  if (!order || !isOpenSalesOrderStatus(order.fulfillmentStatus)) throw new ValidationError(CHOOSE_INVOICE);
  if ((await orderBalance(tx, order)).lte(0)) throw new ValidationError(CHOOSE_INVOICE);
  return order;
}

/** A draft with a reserved deposit keeps its customer: the money belongs to that person. */
export async function assertNoReservedDeposits(tx: TreasuryTx, salesOrderId: string) {
  if (await tx.customerAdvance.count({ where: { salesOrderId } })) {
    throw new ValidationError('A deposit is reserved for this invoice. An admin can remove it first, then change the customer. / يوجد عربون محجوز لهذه الفاتورة. يمكن للمسؤول إزالته أولًا ثم تغيير الزبون.');
  }
}

/** A deposit reserved for a draft stays with it until an admin removes it. */
export function assertNotReservedElsewhere(reservedFor: Pick<SalesOrder, 'id' | 'orderNumber' | 'fulfillmentStatus'> | null, salesOrderId: string | undefined) {
  if (reservedFor && reservedFor.id !== salesOrderId && reservedFor.fulfillmentStatus === 'DRAFT') {
    throw new ValidationError(`This deposit is reserved for ${reservedFor.orderNumber}. An admin can remove it from that invoice first. / هذا العربون محجوز لفاتورة أخرى. يمكن للمسؤول إزالته منها أولًا.`);
  }
}

/** New sale: takes exact amounts, in the sale's currency, off the customer's deposits and onto the debt just made for the sale. `lbpRate` is the rate the screen worked them out with. */
export async function payNewSaleWithDeposits(tx: TreasuryTx, input: { order: Pick<SalesOrder, 'id' | 'branchId' | 'customerId'>; deposits: Array<{ advanceId: string; amount: string }>; userId: string; saleKey: string; lbpRate?: string }): Promise<void> {
  for (const deposit of input.deposits) {
    const advance = await tx.customerAdvance.findFirst({ where: { id: deposit.advanceId, customerId: input.order.customerId!, branchId: input.order.branchId }, include: { salesOrder: true } });
    if (!advance) throw saleDepositChanged();
    assertNotReservedElsewhere(advance.salesOrder, input.order.id);
    await applyCustomerAdvance(tx, { advanceId: advance.id, customerId: advance.customerId, branchId: advance.branchId, userId: input.userId, salesOrderId: input.order.id,
      amount: deposit.amount, lbpRate: input.lbpRate, requestId: uuidFrom({ newSale: input.saleKey, advanceId: advance.id }) }).catch((error: unknown) => {
      throw error instanceof AppError && error.code === 'ADVANCE_INSUFFICIENT' ? saleDepositChanged() : error;
    });
  }
}

/** Reserves one deposit for an undelivered order of the same customer and branch; applies it at once unless the order is a draft. */
export async function putDepositOnOrder(tx: TreasuryTx, input: { advanceId: string; salesOrderId: string; userId: string; requestId: string }): Promise<void> {
  const advance = await tx.customerAdvance.findUnique({ where: { id: input.advanceId }, include: { ...advanceInclude, salesOrder: true } });
  if (!advance) throw new NotFoundError('Deposit not found');
  await treasuryActor(tx, input.userId, advance.branchId);
  const previous = await tx.customerAdvanceApplication.findUnique({ where: { requestId: input.requestId } });
  if (previous) {
    if (previous.advanceId !== advance.id) throw new AppError('This request was already used differently', 409, 'IDEMPOTENCY_CONFLICT');
    return;
  }
  if (advance.salesOrderId === input.salesOrderId && advance.salesOrder?.fulfillmentStatus === 'DRAFT') return;
  assertNotReservedElsewhere(advance.salesOrder, input.salesOrderId);
  if (advance.payment?.voidedAt || advanceHeld(advance).lte(0)) {
    throw new AppError('This deposit holds no unused money / لا يوجد مبلغ متبقٍ في هذا العربون', 409, 'ADVANCE_INSUFFICIENT');
  }
  const order = await depositOrder(tx, { salesOrderId: input.salesOrderId, customerId: advance.customerId, branchId: advance.branchId });
  const changed = await tx.customerAdvance.updateMany({ where: { id: advance.id, version: advance.version }, data: { salesOrderId: order.id, version: { increment: 1 } } });
  if (changed.count !== 1) throw treasuryConcurrent();
  if (order.fulfillmentStatus === 'DRAFT') return;
  const applied = await applyToOrder(tx, { ...advance, version: advance.version + 1 }, order, input.userId, input.requestId);
  if (applied.lte(0)) throw new ValidationError('This deposit is too small to use on that invoice / مبلغ هذا العربون أصغر من أن يُستخدم على هذه الفاتورة');
}

const applicationTarget = { installment: { select: { installmentPlanId: true } } } as const;
type DepositTarget = { salesOrderId: string } | { advanceId: string };

/** Deposits that sit on undelivered orders: their live uses, plus drafts they are only reserved for. Writes nothing. */
async function openUses(tx: TreasuryTx, target: DepositTarget) {
  const orders = 'salesOrderId' in target ? await tx.salesOrder.findMany({ where: { id: target.salesOrderId } }) : null;
  const applications = await tx.customerAdvanceApplication.findMany({ where: { voidedAt: null, ...('advanceId' in target ? { advanceId: target.advanceId } : { OR: orders!.flatMap(order => [
    ...(order.debtId ? [{ debtId: order.debtId }] : []), ...(order.installmentPlanId ? [{ installment: { installmentPlanId: order.installmentPlanId } }] : []),
  ]) }) }, include: applicationTarget, orderBy: [{ appliedAt: 'asc' }, { id: 'asc' }] });
  const linked = orders ?? await tx.salesOrder.findMany({ where: { OR: [
    { debtId: { in: applications.flatMap(row => row.debtId ? [row.debtId] : []) } },
    { installmentPlanId: { in: applications.flatMap(row => row.installment ? [row.installment.installmentPlanId] : []) } },
  ] } });
  const open = linked.filter(order => isOpenSalesOrderStatus(order.fulfillmentStatus));
  const live = applications.filter(row => open.some(order => row.debtId ? order.debtId === row.debtId : order.installmentPlanId === row.installment?.installmentPlanId));
  const reserved = await tx.customerAdvance.findMany({ where: 'advanceId' in target ? { id: target.advanceId } : { salesOrderId: target.salesOrderId },
    include: { ...advanceInclude, salesOrder: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const reservations = reserved.filter(advance => advance.salesOrder && isOpenSalesOrderStatus(advance.salesOrder.fulfillmentStatus));
  const advances = [...reservations, ...await tx.customerAdvance.findMany({ where: { id: { in: live.map(row => row.advanceId), notIn: reservations.map(row => row.id) } },
    include: { ...advanceInclude, salesOrder: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })];
  return advances.map(advance => {
    const uses = live.filter(row => row.advanceId === advance.id);
    const onDraft = reservations.includes(advance) && advance.salesOrder?.fulfillmentStatus === 'DRAFT' && !advance.payment?.voidedAt;
    const amount = uses.reduce((sum, row) => sum.plus(row.advanceAmount), onDraft ? advanceHeld(advance) : new Prisma.Decimal(0));
    return { advance, uses, reserved: reservations.includes(advance), amount };
  });
}

const released = (rows: Awaited<ReturnType<typeof openUses>>): ReleasedDeposit[] => rows.filter(row => row.amount.gt(0))
  .map(({ advance, amount }) => ({ advanceId: advance.id, amount: moneyToApiString(amount, advance.currency), currency: advance.currency }));

/** What releasing would give back, for a preview. Writes nothing. */
export async function depositsToRelease(tx: TreasuryTx, target: DepositTarget): Promise<ReleasedDeposit[]> {
  return released(await openUses(tx, target));
}

/** The deposit moved to another invoice since the person looked. One already off every invoice passes: the removal was a repeat. */
async function assertStillOn(tx: TreasuryTx, rows: Awaited<ReturnType<typeof openUses>>, salesOrderId: string) {
  if (!rows.length) return;
  const order = await tx.salesOrder.findUnique({ where: { id: salesOrderId } });
  const on = order && rows.some(({ advance, uses, reserved }) => (reserved && advance.salesOrderId === order.id)
    || uses.some(use => use.debtId ? use.debtId === order.debtId : use.installment?.installmentPlanId === order.installmentPlanId));
  if (!on) throw new AppError('This deposit is on another invoice now. Nothing was changed. / أصبح هذا العربون على فاتورة أخرى. لم يتغيّر شيء.', 409, 'DEPOSIT_CHANGED');
}

/** Voids uses on undelivered orders and clears the reservation. Give an order or a deposit; `shownOn` is the invoice the person saw the deposit on. */
export async function releaseDeposits(tx: TreasuryTx, input: { userId: string; reason: string; shownOn?: string } & DepositTarget): Promise<ReleasedDeposit[]> {
  await treasuryAdmin(tx, input.userId, 'RELEASE_DEPOSIT', 'advanceId' in input ? input.advanceId : input.salesOrderId);
  const rows = await openUses(tx, 'advanceId' in input ? { advanceId: input.advanceId } : { salesOrderId: input.salesOrderId });
  if (input.shownOn) await assertStillOn(tx, rows, input.shownOn);
  for (const { advance, uses, reserved } of rows) {
    const changed = await tx.customerAdvance.updateMany({ where: { id: advance.id, version: advance.version },
      data: { version: { increment: 1 }, ...(reserved ? { salesOrderId: null } : {}) } });
    if (changed.count !== 1) throw treasuryConcurrent();
    await tx.customerAdvanceApplication.updateMany({ where: { id: { in: uses.map(row => row.id) }, voidedAt: null },
      data: { voidedAt: new Date(), voidedById: input.userId, voidReason: input.reason } });
  }
  const uses = rows.flatMap(row => row.uses);
  await PaymentsService.recomputeAffectedStatuses(tx, { debtIds: [...new Set(uses.flatMap(row => row.debtId ? [row.debtId] : []))].sort(),
    planIds: [...new Set(uses.flatMap(row => row.installment ? [row.installment.installmentPlanId] : []))].sort() }, null);
  return released(rows);
}

import { Currency, Prisma, type Payment, type PaymentMethod } from '@prisma/client';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors';
import type { BranchScope } from '../branches/branch-scope';
import { businessDateToPrisma, parseBusinessDate, prismaDateToBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import { assertPositiveMoney, fromBaseAmount, toBaseAmount } from '../financial/domain/money';
import { calculateDebtBalance, calculateInstallmentBalance, isPaymentAllocationVoided } from '../financial/domain/balances';
import { settlementCredits, summarizeAdvances } from '../financial/domain/settlement-credits';
import { splitPaymentAmounts } from '../financial/domain/currency-allocation';
import { ExchangeRatesService } from '../financial/exchange-rates/exchange-rates.service';
import { PaymentsService } from '../financial/payments/payments.service';
import { activeBox, boxClosedOn, treasuryFingerprint } from './treasury-posting';
import { DEPOSIT_REFUND_CASH_MESSAGE, staffPaymentDate, treasuryActor, treasuryAdmin, treasuryConcurrent, type TreasuryTx } from './treasury-policy';
import { treasuryReadContext } from './treasury-reads';
import { TreasuryService } from './treasury.service';
import { treasuryBaseUsd } from './treasury-money';
import type { ChequeDetails } from './cheque-validation';
import { depositOrder, assertNotReservedElsewhere, putDepositOnOrder } from './deposits/deposit-links';

export const advanceInclude = { applications: true, refunds: true, payment: { include: { cheque: true } } } satisfies Prisma.CustomerAdvanceInclude;
export type LoadedAdvance = Prisma.CustomerAdvanceGetPayload<{ include: typeof advanceInclude }>;
export const advanceHeld = (advance: LoadedAdvance) => new Prisma.Decimal(summarizeAdvances([advance]).held[advance.currency]);
export const uuidFrom = (input: unknown) => { const h = treasuryFingerprint(input); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };

/**
 * The unallocated part of a receipt becomes money we hold for the customer.
 * `prepaidPurchaseId`: that part was just taken off an old prepaid purchase, so a deposit
 * the receipt already has (an overpayment) grows by it. `allowImported`: imported money
 * never entered a box, but is still owed back.
 */
export async function advanceFromPayment(tx: TreasuryTx, payment: Payment, amountInput: Prisma.Decimal, options: { prepaidPurchaseId?: string; allowImported?: boolean } = {}) {
  if (amountInput.lte(0)) return null;
  if (!payment.customerId) throw new ValidationError('An advance needs a named customer');
  const previous = await tx.customerAdvance.findUnique({ where: { paymentId: payment.id } });
  const total = options.prepaidPurchaseId ? amountInput.plus(previous?.amountReceived ?? 0) : amountInput;
  if (previous && !options.prepaidPurchaseId) {
    if (!previous.amountReceived.eq(amountInput)) throw new AppError('This payment has a different advance amount', 409, 'IDEMPOTENCY_CONFLICT');
    return previous;
  }
  if (payment.voidedAt || (payment.treasuryExcludedReason && !options.allowImported)) throw new ValidationError('An advance needs an active treasury receipt');
  const allocations = await tx.paymentAllocation.aggregate({ where: { paymentId: payment.id, voidedAt: null }, _sum: { paymentAmount: true } });
  if (!total.plus(allocations._sum.paymentAmount ?? 0).eq(payment.totalAmount)) throw new ValidationError('The advance must equal the unallocated part of its receipt');
  const received = { amountReceived: total, baseUsd: treasuryBaseUsd(total, payment.currency, payment.exchangeRate),
    requestFingerprint: treasuryFingerprint({ paymentId: payment.id, amount: total.toFixed(2) }), ...(options.prepaidPurchaseId ? { prepaidPurchaseId: options.prepaidPurchaseId } : {}) };
  if (previous) {
    const changed = await tx.customerAdvance.updateMany({ where: { id: previous.id, version: previous.version }, data: { ...received, version: { increment: 1 } } });
    if (changed.count !== 1) throw treasuryConcurrent();
    return tx.customerAdvance.findUniqueOrThrow({ where: { id: previous.id } });
  }
  return tx.customerAdvance.create({ data: { customerId: payment.customerId, branchId: payment.branchId, currency: payment.currency,
    ...received, exchangeRate: payment.exchangeRate,
    businessDate: payment.paymentDate, paymentId: payment.id, requestId: payment.id, createdById: payment.createdById } });
}

/** The box that took this receipt is closed for the day. */
async function receivedInBoxClosedOn(tx: TreasuryTx, paymentId: string | null, date: string) {
  const receipt = paymentId && await tx.treasuryVoucher.findFirst({ where: { sourceId: paymentId, type: 'RECEIPT' }, include: { toBox: true } });
  return Boolean(receipt && receipt.toBox && boxClosedOn(receipt.toBox, date));
}

export interface ReceiveAdvanceCommand { branchId: string; userId: string; customerId: string; amount: string; currency: Currency;
  businessDate: string; paymentMethod: PaymentMethod; requestId: string; boxId?: string; note?: string; cheque?: ChequeDetails;
  /** An undelivered sale of this customer: the deposit is taken off it at once, or reserved while it is a draft. */
  salesOrderId?: string }
export async function recordCustomerAdvance(tx: TreasuryTx, input: ReceiveAdvanceCommand) {
  const actor = await treasuryActor(tx, input.userId, input.branchId), date = parseBusinessDate(input.businessDate);
  staffPaymentDate(actor, date);
  const customer = await tx.customer.findFirst({ where: { id: input.customerId, branchId: input.branchId, deletedAt: null, isActive: true } });
  if (!customer) throw new NotFoundError('Active customer in this branch not found');
  const amount = assertPositiveMoney(input.amount, input.currency);
  const fingerprintOn = (day: string) => treasuryFingerprint({ userId: actor.id, branchId: input.branchId, customerId: customer.id, amount: amount.toFixed(2),
    currency: input.currency, date: day, method: input.paymentMethod, boxId: input.boxId ?? null, note: input.note?.trim() || null, cheque: input.cheque ?? null,
    // Only when given, so requests saved before invoice deposits still replay.
    ...(input.salesOrderId ? { salesOrderId: input.salesOrderId } : {}) });
  const fingerprint = fingerprintOn(date);
  const previous = await tx.customerAdvance.findUnique({ where: { requestId: input.requestId } });
  if (previous) {
    // Staff money is always dated today, so a repeat after midnight differs only by its date. So does an
    // admin's deposit for a day that is closed: it could only be saved on a later one.
    const sameButDate = previous.requestFingerprint === fingerprintOn(prismaDateToBusinessDate(previous.businessDate));
    if (previous.requestFingerprint !== fingerprint && !(sameButDate && (actor.role !== 'ADMIN' || await receivedInBoxClosedOn(tx, previous.paymentId, date)))) throw new AppError('This advance request was already used differently', 409, 'IDEMPOTENCY_CONFLICT');
    return previous;
  }
  if (input.salesOrderId) await depositOrder(tx, { salesOrderId: input.salesOrderId, customerId: customer.id, branchId: input.branchId });
  const exchangeRate = await ExchangeRatesService.snapshotFor(input.currency, businessDateToPrisma(date), tx);
  const payment = await tx.payment.create({ data: { branchId: input.branchId, customerId: customer.id, totalAmount: amount, currency: input.currency,
    exchangeRate, baseAmount: treasuryBaseUsd(amount, input.currency, exchangeRate), paymentDate: businessDateToPrisma(date), paymentMethod: input.paymentMethod,
    notes: input.note?.trim() || null, idempotencyKey: `customer-advance:${input.requestId}`, idempotencyFingerprint: fingerprint, createdById: actor.id } });
  await TreasuryService.receivePayment(tx, payment, { boxId: input.boxId, cheque: input.cheque });
  const advance = await tx.customerAdvance.create({ data: { branchId: input.branchId, customerId: customer.id, currency: input.currency, amountReceived: amount,
    exchangeRate, baseUsd: payment.baseAmount, businessDate: payment.paymentDate, paymentId: payment.id, requestId: input.requestId,
    requestFingerprint: fingerprint, note: input.note?.trim() || null, createdById: actor.id } });
  if (!input.salesOrderId) return advance;
  await putDepositOnOrder(tx, { advanceId: advance.id, salesOrderId: input.salesOrderId, userId: actor.id,
    requestId: uuidFrom({ requestId: input.requestId, salesOrderId: input.salesOrderId }) });
  return tx.customerAdvance.findUniqueOrThrow({ where: { id: advance.id } });
}

export interface ApplyAdvanceCommand { advanceId: string; customerId: string; branchId: string; userId: string;
  debtId?: string; installmentId?: string; salesOrderId?: string; amount: string; requestId: string;
  /** USD to LBP rate already checked for this sale; today's rate when left out. */
  lbpRate?: string }
type Target = { debtId?: string; installmentId?: string; planId?: string; currency: Currency; rate: Prisma.Decimal; remaining: Prisma.Decimal; cancelled: boolean };
const obligationInclude = { returnAllocations: true, advanceApplications: true, paymentAllocations: { include: { payment: true } } } as const;
type TargetInput = Pick<ApplyAdvanceCommand, 'customerId' | 'branchId' | 'debtId' | 'installmentId' | 'salesOrderId'>;
export const saleTargets = (tx: TreasuryTx, input: Required<Pick<ApplyAdvanceCommand, 'customerId' | 'branchId' | 'salesOrderId'>>) => targetsFor(tx, input);
async function targetsFor(tx: TreasuryTx, input: TargetInput): Promise<Target[]> {
  if ([input.debtId, input.installmentId, input.salesOrderId].filter(Boolean).length !== 1) throw new ValidationError('Choose one debt, installment or sale balance');
  let debtId = input.debtId, planId: string | undefined;
  if (input.salesOrderId) {
    const order = await tx.salesOrder.findFirst({ where: { id: input.salesOrderId, branchId: input.branchId, customerId: input.customerId } });
    if (!order) throw new NotFoundError('Sale in this customer branch not found');
    if (['DRAFT', 'CANCELLED'].includes(order.fulfillmentStatus)) throw new ValidationError('Apply advances to an open confirmed sale');
    debtId = order.debtId ?? undefined; planId = order.installmentPlanId ?? undefined;
    if (!debtId && !planId) throw new ValidationError('This sale has no linked open debt or installment plan');
  }
  if (debtId) {
    const debt = await tx.debt.findFirst({ where: { id: debtId, branchId: input.branchId, customerId: input.customerId }, include: obligationInclude });
    if (!debt) throw new NotFoundError('Debt in this customer branch not found');
    if (debt.kind !== 'STANDARD') throw new ValidationError('Apply an advance to a standard debt, installment or sale balance');
    const balance = calculateDebtBalance({ originalAmount: debt.originalAmount, credits: settlementCredits(debt),
      allocations: debt.paymentAllocations.map(row => ({ amount: row.amount, isVoided: isPaymentAllocationVoided(row) })) });
    return [{ debtId: debt.id, currency: debt.currency, rate: debt.exchangeRate, remaining: balance.remainingBalance, cancelled: debt.status === 'CANCELLED' || Boolean(debt.cancelledAt) }];
  }
  const rows = await tx.installment.findMany({ where: { ...(input.installmentId ? { id: input.installmentId } : { installmentPlanId: planId }),
    installmentPlan: { customerId: input.customerId, branchId: input.branchId } }, include: { ...obligationInclude, installmentPlan: true },
    orderBy: [{ dueDate: 'asc' }, { installmentNumber: 'asc' }] });
  if (!rows.length) throw new NotFoundError('Installment in this customer branch not found');
  return rows.map(row => ({ installmentId: row.id, planId: row.installmentPlanId, currency: row.installmentPlan.currency, rate: row.installmentPlan.exchangeRate,
    remaining: calculateInstallmentBalance({ amountDue: row.amountDue, credits: settlementCredits(row),
      allocations: row.paymentAllocations.map(a => ({ amount: a.amount, isVoided: isPaymentAllocationVoided(a) })) }).remainingBalance,
    cancelled: row.status === 'CANCELLED' || row.installmentPlan.status === 'CANCELLED' || Boolean(row.installmentPlan.cancelledAt) }));
}

export async function applyCustomerAdvance(tx: TreasuryTx, input: ApplyAdvanceCommand) {
  await treasuryActor(tx, input.userId, input.branchId);
  const advance = await tx.customerAdvance.findFirst({ where: { id: input.advanceId, customerId: input.customerId, branchId: input.branchId }, include: advanceInclude });
  if (!advance) throw new NotFoundError('Advance in this customer branch not found');
  const targets = await targetsFor(tx, input), currency = targets[0].currency, amount = assertPositiveMoney(input.amount, currency);
  const fingerprint = treasuryFingerprint({ advanceId: input.advanceId, customerId: input.customerId, branchId: input.branchId, userId: input.userId,
    debtId: input.debtId ?? null, installmentId: input.installmentId ?? null, salesOrderId: input.salesOrderId ?? null,
    amount: amount.toFixed(2), currency, requestId: input.requestId });
  const previous = await tx.customerAdvanceApplication.findUnique({ where: { requestId: input.requestId } });
  if (previous) {
    if (previous.requestFingerprint !== fingerprint) throw new AppError('This application request was already used differently', 409, 'IDEMPOTENCY_CONFLICT');
    return tx.customerAdvanceApplication.findMany({ where: { requestFingerprint: fingerprint, advanceId: advance.id } });
  }
  if (advance.payment?.voidedAt) throw new ValidationError('A reversed advance receipt cannot be used');
  if (advance.salesOrderId) {
    const reservedFor = await tx.salesOrder.findUniqueOrThrow({ where: { id: advance.salesOrderId } });
    // The draft's own debt or plan is still that invoice.
    const sameInvoice = targets.some(target => target.debtId ? target.debtId === reservedFor.debtId : target.planId === reservedFor.installmentPlanId);
    assertNotReservedElsewhere(reservedFor, sameInvoice ? reservedFor.id : input.salesOrderId);
  }
  const eligible = targets.filter(target => !target.cancelled && target.remaining.gt(0));
  if (amount.gt(eligible.reduce((sum, target) => sum.plus(target.remaining), new Prisma.Decimal(0)))) throw new ValidationError('Advance application exceeds the open obligation balance');
  const date = todayInBusinessTimezone(), cross = advance.currency !== currency;
  if (businessDateToPrisma(date) < advance.businessDate) throw new ValidationError('An advance cannot be applied before its receipt date');
  const rate = cross ? input.lbpRate ? new Prisma.Decimal(input.lbpRate) : await ExchangeRatesService.snapshotFor(Currency.LBP, businessDateToPrisma(date), tx)
    : currency === 'LBP' ? advance.exchangeRate : new Prisma.Decimal(1);
  const converted = !cross ? amount : advance.currency === 'USD' ? toBaseAmount(amount, Currency.LBP, rate, Prisma.Decimal.ROUND_HALF_UP)
    : fromBaseAmount(amount, Currency.LBP, rate, Prisma.Decimal.ROUND_HALF_UP);
  if (converted.lte(0)) throw new ValidationError('The converted advance amount must be positive');
  // Lira worth less than one cent could never be used again, so the last use takes them too.
  const held = advanceHeld(advance), leftover = held.minus(converted);
  const used = cross && advance.currency === Currency.LBP && leftover.gt(0) && leftover.lt(rate.mul('0.01')) ? held : converted;
  if (used.gt(held)) throw new AppError('This advance does not hold enough unapplied money', 409, 'ADVANCE_INSUFFICIENT');
  const changed = await tx.customerAdvance.updateMany({ where: { id: advance.id, version: advance.version }, data: { version: { increment: 1 } } });
  if (changed.count !== 1) throw treasuryConcurrent();
  let left = amount;
  const portions: Array<{ target: Target; amount: Prisma.Decimal }> = [];
  for (const target of eligible) { if (left.eq(0)) break; const applied = Prisma.Decimal.min(left, target.remaining); portions.push({ target, amount: applied }); left = left.minus(applied); }
  const advanceAmounts = splitPaymentAmounts({ obligationAmounts: portions.map(row => row.amount), totalPaymentAmount: used,
    paymentCurrency: advance.currency, obligationCurrency: currency, exchangeRate: rate });
  const applications = [];
  for (const [index, portion] of portions.entries()) {
    if (advanceAmounts[index].lte(0)) throw new ValidationError('Each converted installment application must consume a positive advance amount');
    const baseUsd = toBaseAmount(portion.amount, currency, currency === 'USD' ? new Prisma.Decimal(1) : rate, Prisma.Decimal.ROUND_HALF_UP);
    const fxDifferenceUsd = currency === 'USD' ? new Prisma.Decimal(0) : baseUsd.minus(toBaseAmount(portion.amount, currency, portion.target.rate, Prisma.Decimal.ROUND_HALF_UP));
    applications.push(await tx.customerAdvanceApplication.create({ data: { advanceId: advance.id, branchId: input.branchId, customerId: input.customerId,
      debtId: portion.target.debtId ?? null, installmentId: portion.target.installmentId ?? null, amount: portion.amount, advanceAmount: advanceAmounts[index], currency,
      exchangeRate: rate, baseUsd, fxDifferenceUsd, businessDate: businessDateToPrisma(date), requestId: index === 0 ? input.requestId : uuidFrom({ requestId: input.requestId, index }),
      requestFingerprint: fingerprint, appliedById: input.userId } }));
  }
  await PaymentsService.recomputeAffectedStatuses(tx, { debtIds: [...new Set(portions.flatMap(row => row.target.debtId ? [row.target.debtId] : []))].sort(),
    planIds: [...new Set(portions.flatMap(row => row.target.planId ? [row.target.planId] : []))].sort() }, date);
  return applications;
}

export async function refundCustomerAdvance(tx: TreasuryTx, input: { advanceId: string; customerId: string; branchId: string; userId: string;
  amount: string; boxId: string; businessDate: string; reason: string; requestId: string }) {
  await treasuryActor(tx, input.userId, input.branchId);
  await treasuryAdmin(tx, input.userId, 'REFUND_CUSTOMER_ADVANCE', input.advanceId);
  const advance = await tx.customerAdvance.findFirst({ where: { id: input.advanceId, customerId: input.customerId, branchId: input.branchId }, include: advanceInclude });
  if (!advance) throw new NotFoundError('Advance in this customer branch not found');
  const reason = input.reason.trim(), date = parseBusinessDate(input.businessDate), amount = assertPositiveMoney(input.amount, advance.currency);
  if (!reason) throw new ValidationError('An advance refund reason is required');
  const fingerprint = treasuryFingerprint({ advanceId: input.advanceId, customerId: input.customerId, branchId: input.branchId, userId: input.userId,
    amount: amount.toFixed(2), boxId: input.boxId, reason, date, requestId: input.requestId });
  const previous = await tx.customerAdvanceRefund.findUnique({ where: { requestId: input.requestId } });
  if (previous) {
    if (previous.requestFingerprint !== fingerprint) throw new AppError('This refund request was already used differently', 409, 'IDEMPOTENCY_CONFLICT');
    return previous;
  }
  if (advance.payment?.cheque && advance.payment.cheque.status !== 'CLEARED') throw new ValidationError('The funding cheque must clear before an advance cash refund');
  if (businessDateToPrisma(date) < advance.businessDate) throw new ValidationError('An advance cannot be refunded before its receipt date');
  if (amount.gt(advanceHeld(advance))) throw new AppError('This advance does not hold enough refundable money', 409, 'ADVANCE_INSUFFICIENT');
  const box = await activeBox(tx, input.boxId, input.branchId, advance.currency);
  if (box.kind === 'CUSTODY' && box.ownerUserId !== input.userId) throw new ValidationError('Refund an advance from your own custody or a branch box');
  if (box.kind === 'CHEQUE_WALLET') throw new ValidationError('Cheque wallets move only through cheque actions');
  const changed = await tx.customerAdvance.updateMany({ where: { id: advance.id, version: advance.version }, data: { version: { increment: 1 } } });
  if (changed.count !== 1) throw treasuryConcurrent();
  const refund = await tx.customerAdvanceRefund.create({ data: { advanceId: advance.id, branchId: input.branchId, amount, businessDate: businessDateToPrisma(date),
    requestId: input.requestId, requestFingerprint: fingerprint, reason, refundedById: input.userId } });
  const rate = await ExchangeRatesService.snapshotFor(advance.currency, businessDateToPrisma(date), tx);
  await TreasuryService.pay(tx, { branchId: input.branchId, userId: input.userId, sourceType: 'CUSTOMER_ADVANCE_REFUND', sourceId: refund.id,
    amount, currency: advance.currency, exchangeRate: rate, businessDate: date, boxId: box.id,
    method: box.kind === 'BANK' ? 'BANK_TRANSFER' : advance.currency === 'USD' ? 'CASH_USD' : 'CASH_LBP', reason, requireCashOnHand: true, cashFailureMessage: DEPOSIT_REFUND_CASH_MESSAGE });
  return refund;
}

export async function voidAdvanceApplications(tx: TreasuryTx, paymentId: string, userId: string, reason: string) {
  const advance = await tx.customerAdvance.findUnique({ where: { paymentId }, include: { ...advanceInclude, applications: { include: { installment: { select: { installmentPlanId: true } } } } } });
  if (!advance) return { debtIds: [], planIds: [] };
  if (advance.refunds.length) throw new ValidationError('An advance receipt with refunds cannot be voided independently');
  const changed = await tx.customerAdvance.updateMany({ where: { id: advance.id, version: advance.version }, data: { version: { increment: 1 }, salesOrderId: null } });
  if (changed.count !== 1) throw treasuryConcurrent();
  await tx.customerAdvanceApplication.updateMany({ where: { advanceId: advance.id, voidedAt: null }, data: { voidedAt: new Date(), voidedById: userId, voidReason: reason } });
  return { debtIds: [...new Set(advance.applications.flatMap(row => row.debtId ? [row.debtId] : []))],
    planIds: [...new Set(advance.applications.flatMap(row => row.installment ? [row.installment.installmentPlanId] : []))] };
}

export async function customerAdvanceBalances(tx: TreasuryTx, customerId: string, userId: string, scope: BranchScope) {
  const { actor, branchIds } = await treasuryReadContext(tx, userId, scope);
  const customer = await tx.customer.findFirst({ where: { id: customerId, branchId: { in: branchIds }, deletedAt: null } });
  if (!customer) throw new NotFoundError('Customer in these branches not found');
  const advances = await tx.customerAdvance.findMany({ where: { customerId, branchId: customer.branchId }, include: advanceInclude, orderBy: { createdAt: 'desc' } });
  return { ...summarizeAdvances(advances), advances: advances.map(({ payment, ...row }) => ({ ...row,
    payment: payment ? { id: payment.id, paymentMethod: payment.paymentMethod, voidedAt: payment.voidedAt } : null,
    heldAmount: advanceHeld({ ...row, payment }).toFixed(row.currency === 'USD' ? 2 : 0),
    canRefund: actor.role === 'ADMIN' && !payment?.voidedAt && (!payment?.cheque || payment.cheque.status === 'CLEARED') && advanceHeld({ ...row, payment }).gt(0) })) };
}

/** Native open balances for the customer's advance picker; no money moves. */
export async function customerAdvanceTargets(tx: TreasuryTx, customerId: string, userId: string, scope: BranchScope) {
  const { branchIds } = await treasuryReadContext(tx, userId, scope);
  const customer = await tx.customer.findFirst({ where: { id: customerId, branchId: { in: branchIds }, deletedAt: null } });
  if (!customer) throw new NotFoundError('Customer in these branches not found');
  const credits = { returnAllocations: true, advanceApplications: true, paymentAllocations: { include: { payment: { select: { voidedAt: true } } } } } as const;
  const [debts, plans, sales] = await Promise.all([
    tx.debt.findMany({ where: { customerId, branchId: customer.branchId, kind: 'STANDARD', status: { not: 'CANCELLED' }, cancelledAt: null }, include: credits, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }] }),
    tx.installmentPlan.findMany({ where: { customerId, branchId: customer.branchId, status: { not: 'CANCELLED' }, cancelledAt: null }, include: { installments: { where: { status: { not: 'CANCELLED' } }, include: credits, orderBy: { installmentNumber: 'asc' } } } }),
    tx.salesOrder.findMany({ where: { customerId, branchId: customer.branchId, fulfillmentStatus: { notIn: ['DRAFT', 'CANCELLED'] } }, select: { id: true, orderNumber: true, debtId: true, installmentPlanId: true, currency: true } }),
  ]);
  // One sale is listed as itself and as its debt or plan; `salesOrderId` lets a screen show it once.
  const targets: Array<{ kind: 'debt' | 'installment' | 'sale'; id: string; label: string; currency: Currency; remainingAmount: string; salesOrderId: string | null }> = [];
  const saleOfDebt = new Map(sales.map(sale => [sale.debtId, sale.id])), saleOfPlan = new Map(sales.map(sale => [sale.installmentPlanId, sale.id]));
  const debtRemaining = new Map<string, Prisma.Decimal>(), planRemaining = new Map<string, Prisma.Decimal>();
  const allocations = (rows: typeof debts[number]['paymentAllocations']) => rows.map(row => ({ amount: row.amount, isVoided: isPaymentAllocationVoided(row) }));
  for (const debt of debts) {
    const balance = calculateDebtBalance({ originalAmount: debt.originalAmount, allocations: allocations(debt.paymentAllocations), credits: settlementCredits(debt).map(row => ({ amount: row.amount })) });
    debtRemaining.set(debt.id, balance.remainingBalance);
    if (balance.remainingBalance.gt(0)) targets.push({ kind: 'debt', id: debt.id, label: debt.description, currency: debt.currency, remainingAmount: balance.remainingBalance.toFixed(debt.currency === 'LBP' ? 0 : 2), salesOrderId: saleOfDebt.get(debt.id) ?? null });
  }
  for (const plan of plans) {
    let remaining = new Prisma.Decimal(0);
    for (const installment of plan.installments) {
      const balance = calculateInstallmentBalance({ amountDue: installment.amountDue, allocations: allocations(installment.paymentAllocations), credits: settlementCredits(installment).map(row => ({ amount: row.amount })) });
      remaining = remaining.plus(balance.remainingBalance);
      if (balance.remainingBalance.gt(0)) targets.push({ kind: 'installment', id: installment.id, label: `${plan.description} · ${installment.installmentNumber}`, currency: plan.currency, remainingAmount: balance.remainingBalance.toFixed(plan.currency === 'LBP' ? 0 : 2), salesOrderId: saleOfPlan.get(plan.id) ?? null });
    }
    planRemaining.set(plan.id, remaining);
  }
  for (const sale of sales) {
    const remaining = (sale.debtId ? debtRemaining.get(sale.debtId) : sale.installmentPlanId ? planRemaining.get(sale.installmentPlanId) : undefined) ?? new Prisma.Decimal(0);
    if (remaining.gt(0)) targets.push({ kind: 'sale', id: sale.id, label: sale.orderNumber, currency: sale.currency, remainingAmount: remaining.toFixed(sale.currency === 'LBP' ? 0 : 2), salesOrderId: sale.id });
  }
  return targets;
}

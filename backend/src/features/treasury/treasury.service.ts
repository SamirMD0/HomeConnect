import { Currency, PaymentMethod, Prisma, type CashRefund, type Payment, type SupplierTransaction, type SupplierPaymentMethod } from '@prisma/client';
import { AppError, AuthorizationError, ValidationError } from '../../lib/errors';
import { activeBox, movementFingerprint, postTreasuryVoucher, replayVoucher, type TreasurySource, type TreasuryMovement } from './treasury-posting';
import { ADMIN_CUSTODY_CASH_MESSAGE, BOX_CASH_MESSAGE, REVERSAL_CASH_MESSAGE, assertExpenseKindAllowed, staffPaymentDate, treasuryActor, treasuryAdmin, treasuryConcurrent, type TreasuryActor, type TreasuryTx } from './treasury-policy';
import { prismaDateToBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import { adjustBox, decideTransfer, finalizePendingTransfer, openBox, transfer } from './treasury-operations';
import { treasuryFingerprint } from './treasury-posting';
import type { ChequeDetails } from './cheque-validation';
import { closeDay, closePreview } from './treasury-close';
import { createBox, seedBranchBoxes, setKeeper, updateBox } from './treasury-admin';
import { ExchangeRatesService } from '../financial/exchange-rates/exchange-rates.service';
import { businessDateToPrisma } from '../financial/domain/business-date';
import { NotificationsService } from '../notifications/notifications.service';
import { customerPaidTitle, customerRoute } from '../notifications/payment-words';

export interface TreasuryReceipt extends TreasuryMovement {
  method: PaymentMethod;
  boxId?: string;
  enforceStaffDate?: boolean;
  currentDateIfClosed?: boolean;
}

export interface TreasuryPayment extends TreasuryMovement {
  method: SupplierPaymentMethod;
  boxId?: string;
  requireCashOnHand?: boolean;
  cashFailureMessage?: string;
  currentDateIfClosed?: boolean;
}

export class TreasuryService {
  static async writeOffShortage(tx: TreasuryTx, input: { branchId: string; userId: string; shortageId: string; businessDate: string; reason: string }) {
    await treasuryActor(tx, input.userId, input.branchId);
    await treasuryAdmin(tx, input.userId, 'WRITE_OFF_STAFF_SHORTAGE', input.shortageId);
    const reason = input.reason.trim();
    if (!reason) throw new ValidationError('A write-off reason is required');
    const shortage = await tx.staffShortage.findFirst({ where: { id: input.shortageId, branchId: input.branchId }, include: { writeOff: true } });
    if (!shortage) throw new AppError('Staff shortage not found', 404, 'NOT_FOUND');
    if (shortage.writeOff) {
      if (shortage.writeOff.reason !== reason || prismaDateToBusinessDate(shortage.writeOff.businessDate) !== input.businessDate) throw new AppError('This shortage was already written off with different details', 409, 'IDEMPOTENCY_CONFLICT');
      return shortage.writeOff;
    }
    if (shortage.settledAt) throw new ValidationError('A settled shortage cannot be written off');
    if (input.businessDate < prismaDateToBusinessDate(shortage.createdAt)) throw new ValidationError('A shortage cannot be written off before it was recorded');
    const date = businessDateToPrisma(input.businessDate);
    const rate = await ExchangeRatesService.snapshotFor(shortage.currency, date, tx);
    const baseUsd = shortage.currency === 'USD' ? shortage.amount : shortage.amount.div(rate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    return tx.staffShortageWriteOff.create({ data: { shortageId: shortage.id, branchId: shortage.branchId, businessDate: date, exchangeRate: rate, baseUsd, reason, createdById: input.userId } });
  }
  static async expenseMovement(tx: TreasuryTx, input: TreasuryMovement & { boxId: string; capital: boolean;
    categoryKind?: 'EXPENSE' | 'OWNER_WITHDRAWAL' | 'CAPITAL_IN' }) {
    const actor = await treasuryActor(tx, input.userId, input.branchId);
    const box = await activeBox(tx, input.boxId, input.branchId, input.currency);
    if (actor.role === 'ADMIN') await treasuryAdmin(tx, actor.id, 'RECORD_EXPENSE', input.sourceId);
    else {
      // Second layer: recordExpense already refuses owner-money categories for staff.
      assertExpenseKindAllowed(actor.role, input.capital ? 'CAPITAL_IN' : input.categoryKind ?? 'EXPENSE');
      if (actor.role !== 'ACCOUNTANT' || box.kind !== 'CUSTODY' || box.ownerUserId !== actor.id) throw new AuthorizationError('Accountants record expenses only from their own custody');
      staffPaymentDate(actor, input.businessDate);
    }
    return postTreasuryVoucher(tx, { ...input, cashFailureMessage: BOX_CASH_MESSAGE, type: input.capital ? 'RECEIPT' : 'PAYMENT', sourceDirection: input.capital ? 'IN' : 'OUT',
      fromBoxId: input.capital ? null : box.id, toBoxId: input.capital ? box.id : null, requireCashOnHand: !input.capital });
  }

  static openBox = openBox;
  static adjustBox = adjustBox;
  static transfer = transfer;
  static decideTransfer = decideTransfer;
  static closeDay = closeDay;
  static closePreview = closePreview;
  static createBox = createBox;
  static updateBox = updateBox;
  static setKeeper = setKeeper;
  static seedBranchBoxes = seedBranchBoxes;

  static async settleShortage(tx: TreasuryTx, input: { branchId: string; userId: string; shortageId: string; businessDate: string; method: PaymentMethod; boxId?: string }) {
    await treasuryActor(tx, input.userId, input.branchId);
    await treasuryAdmin(tx, input.userId, 'SETTLE_STAFF_SHORTAGE', input.shortageId);
    const shortage = await tx.staffShortage.findFirst({ where: { id: input.shortageId, branchId: input.branchId }, include: { settledVoucher: true, writeOff: true } });
    if (!shortage) throw new AppError('Staff shortage not found', 404, 'NOT_FOUND');
    if (shortage.writeOff) throw new ValidationError('This shortage has been written off');
    const rate = shortage.settledVoucher?.exchangeRate ?? await ExchangeRatesService.snapshotFor(shortage.currency, businessDateToPrisma(input.businessDate), tx);
    const voucher = await this.receive(tx, { ...input, sourceType: 'SHORTAGE_SETTLEMENT', sourceId: shortage.id, amount: shortage.amount,
      currency: shortage.currency, exchangeRate: rate, reason: 'Staff shortage settled' });
    if (shortage.settledAt) {
      if (shortage.settledVoucherId !== voucher.id) throw new AppError('Review the shortage settlement voucher before recording another receipt', 409, 'TREASURY_SETTLEMENT_MISMATCH');
      return voucher;
    }
    const changed = await tx.staffShortage.updateMany({ where: { id: shortage.id, settledAt: null }, data: { settledAt: new Date(), settledVoucherId: voucher.id } });
    if (changed.count !== 1) throw treasuryConcurrent();
    return voucher;
  }
  static async receivePayment(tx: TreasuryTx, payment: Payment, options: { boxId?: string; enforceStaffDate?: boolean; correctingUserId?: string; cheque?: ChequeDetails; legacyBankChequeSourceId?: string } = {}) {
    const voucher = await this.postPaymentReceipt(tx, payment, options);
    // A correction re-posts an existing payment: the owner already heard about it.
    if (voucher && !options.correctingUserId) await notifyPaymentRecorded(tx, payment, voucher);
    return voucher;
  }

  private static async postPaymentReceipt(tx: TreasuryTx, payment: Payment, options: { boxId?: string; enforceStaffDate?: boolean; correctingUserId?: string; cheque?: ChequeDetails; legacyBankChequeSourceId?: string }) {
    if (payment.treasuryExcludedReason) return null;
    if (payment.paymentMethod === 'CHECK') {
      const sourceId = options.legacyBankChequeSourceId ?? payment.id;
      const legacy = !await tx.cheque.findUnique({ where: { paymentId: sourceId } }) && await tx.treasuryVoucher.findFirst({ where: {
        sourceType: 'CUSTOMER_PAYMENT', sourceId, branchId: payment.branchId, currency: payment.currency, type: 'RECEIPT', toBox: { kind: 'BANK' },
      } });
      if (!legacy) {
        const { recordReceivedCheque } = await import('./cheques.js');
        return recordReceivedCheque(tx, payment, options.cheque, options);
      }
      if (options.cheque) throw new ValidationError('Correct the existing bank receipt without adding a new cheque');
    }
    if (options.correctingUserId) await treasuryAdmin(tx, options.correctingUserId, 'TREASURY_CORRECT_CUSTOMER_PAYMENT', payment.id);
    return this.receive(tx, { sourceType: 'CUSTOMER_PAYMENT', sourceId: payment.id, sourceRevision: payment.treasuryRevision,
      branchId: payment.branchId, userId: options.correctingUserId ?? payment.createdById, amount: payment.totalAmount, currency: payment.currency,
      exchangeRate: payment.exchangeRate, baseUsd: payment.baseAmount, businessDate: prismaDateToBusinessDate(payment.paymentDate),
      method: payment.paymentMethod, boxId: options.boxId, enforceStaffDate: options.enforceStaffDate ?? true, currentDateIfClosed: Boolean(options.correctingUserId) });
  }

  static async reverseSource(tx: TreasuryTx, input: TreasurySource & { branchId: string; userId: string; reason: string; boxId?: string; excluded?: boolean;
    originalDirection?: 'IN' | 'OUT'; reversalDirection?: 'IN_REVERSAL' | 'OUT_REVERSAL' }) {
    await treasuryActor(tx, input.userId, input.branchId);
    await treasuryAdmin(tx, input.userId, 'TREASURY_REVERSE_SOURCE', input.sourceId);
    if (input.excluded) return null;
    if (!input.reason.trim()) throw new ValidationError('A reversal reason is required');
    if (input.sourceType === 'CURRENCY_EXCHANGE' && (!input.originalDirection || !input.reversalDirection)) throw new ValidationError('Reverse both currency-exchange vouchers together');
    const original = await tx.treasuryVoucher.findFirst({ where: { sourceType: input.sourceType, sourceId: input.sourceId, sourceRevision: input.sourceRevision ?? 0,
      ...(input.originalDirection ? { sourceDirection: input.originalDirection } : {}), type: { in: ['RECEIPT', 'PAYMENT'] } } });
    if (!original || original.branchId !== input.branchId) throw new AppError('The original money voucher is missing; ask an admin to review treasury checks', 409, 'TREASURY_SOURCE_MISSING');
    const previous = await tx.treasuryVoucher.findUnique({ where: { reversesVoucherId: original.id } });
    if (previous) {
      if (previous.reason !== input.reason.trim() || (input.boxId && ![previous.fromBoxId, previous.toBoxId].includes(input.boxId))) throw new AppError('This reversal was already recorded differently', 409, 'IDEMPOTENCY_CONFLICT');
      return previous;
    }
    if (original.status !== 'POSTED') throw new ValidationError('Only a posted source voucher can be reversed');
    const receipt = original.type === 'RECEIPT';
    const boxId = input.boxId ?? (receipt ? original.toBoxId : original.fromBoxId)!;
    const reverse = await postTreasuryVoucher(tx, { ...input, businessDate: todayInBusinessTimezone(), amount: original.amount, currency: original.currency,
      exchangeRate: original.exchangeRate, baseUsd: original.baseUsd, type: 'REVERSAL', sourceDirection: input.reversalDirection ?? 'REVERSAL',
      reversesVoucherId: original.id, fromBoxId: receipt ? boxId : null, toBoxId: receipt ? null : boxId, requireCashOnHand: receipt,
      cashFailureMessage: REVERSAL_CASH_MESSAGE, custodyCashMessage: ADMIN_CUSTODY_CASH_MESSAGE });
    const changed = await tx.treasuryVoucher.updateMany({ where: { id: original.id, status: 'POSTED' }, data: { status: 'REVERSED' } });
    if (changed.count !== 1) throw treasuryConcurrent();
    return reverse;
  }

  static async supplierPayment(tx: TreasuryTx, payment: SupplierTransaction, options: { userId?: string; boxId?: string; currentDate?: boolean; cheque?: ChequeDetails } = {}) {
    if (payment.type !== 'SUPPLIER_PAYMENT' || payment.treasuryExcludedReason) return null;
    if (payment.paymentMethod === 'CHEQUE') {
      const legacy = !await tx.cheque.findUnique({ where: { supplierTransactionId: payment.id } }) && await tx.treasuryVoucher.findFirst({ where: {
        sourceType: 'SUPPLIER_PAYMENT', sourceId: payment.id, branchId: payment.branchId, currency: payment.currency, type: 'PAYMENT', fromBox: { kind: 'BANK' },
      } });
      if (!legacy) {
        const { recordWrittenCheque } = await import('./cheques.js');
        await recordWrittenCheque(tx, payment, options.cheque, options.boxId, options.userId);
        return null;
      }
      if (options.cheque) throw new ValidationError('Correct the existing bank payment without adding a new cheque');
    }
    return this.pay(tx, { sourceType: 'SUPPLIER_PAYMENT', sourceId: payment.id, sourceRevision: payment.treasuryRevision,
      branchId: payment.branchId, userId: options.userId ?? payment.createdById, amount: payment.amount, currency: payment.currency,
      exchangeRate: payment.exchangeRate, baseUsd: payment.baseAmount, businessDate: options.currentDate ? todayInBusinessTimezone() : prismaDateToBusinessDate(payment.transactionDate),
      method: payment.paymentMethod ?? (payment.currency === 'LBP' ? 'CASH_LBP' : 'CASH_USD'), boxId: options.boxId, currentDateIfClosed: options.currentDate });
  }

  static async refund(tx: TreasuryTx, refund: CashRefund, date: string, boxId?: string) {
    if (refund.treasuryExcludedReason) return null;
    return this.pay(tx, { sourceType: 'CUSTOMER_REFUND', sourceId: refund.id, branchId: refund.branchId, userId: refund.processedById,
      amount: refund.amount, currency: refund.currency, exchangeRate: refund.exchangeRate, baseUsd: refund.baseAmount,
      businessDate: date, method: refund.currency === 'LBP' ? 'CASH_LBP' : 'CASH_USD', boxId });
  }

  static async reverseRefund(tx: TreasuryTx, refund: CashRefund, reversalId: string, userId: string, recovered: boolean, reason: string) {
    await treasuryActor(tx, userId, refund.branchId);
    await treasuryAdmin(tx, userId, 'TREASURY_RETURN_REVERSAL', reversalId);
    if (recovered) return this.receive(tx, { sourceType: 'RETURN_REVERSAL', sourceId: reversalId, branchId: refund.branchId, userId,
      amount: refund.amount, currency: refund.currency, exchangeRate: refund.exchangeRate, baseUsd: refund.baseAmount,
      businessDate: todayInBusinessTimezone(), method: 'CASH', reason });
    if (!reason.trim()) throw new ValidationError('Explain the unrecovered cash');
    return tx.staffShortage.upsert({ where: { source_sourceId: { source: 'UNRECOVERED_REFUND', sourceId: reversalId } }, update: {},
      create: { branchId: refund.branchId, userId: refund.processedById, currency: refund.currency, amount: refund.amount,
        source: 'UNRECOVERED_REFUND', sourceId: reversalId, reason: reason.trim(), createdById: userId } });
  }

  static async custody(tx: TreasuryTx, actor: TreasuryActor, branchId: string, currency: Currency) {
    // A brand-new custody box is empty by definition, so it is counted (opened) at zero from creation.
    const box = await tx.cashBox.upsert({ where: { ownerUserId_branchId_currency: { ownerUserId: actor.id, branchId, currency } },
      create: { ownerUserId: actor.id, branchId, currency, kind: 'CUSTODY', name: `${actor.fullName.slice(0, 140)} · ${currency}`, openedAt: new Date(), openedById: actor.id }, update: {},
    }).catch(error => { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw treasuryConcurrent(); throw error; });
    if (!box.isActive) throw new ValidationError('Your custody box is inactive. Ask an admin to reactivate it.');
    return box;
  }

  static async bank(tx: TreasuryTx, branchId: string, currency: Currency) {
    const box = await tx.cashBox.findFirst({ where: { branchId, currency, kind: 'BANK', isActive: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    if (!box) throw new ValidationError(`No active ${currency} bank box in this branch. Ask an admin to create one. / لا يوجد صندوق مصرفي نشط بهذه العملة. اطلب من المسؤول إنشاءه.`);
    return box;
  }

  static async chequeWallet(tx: TreasuryTx, branchId: string, currency: Currency, userId: string) {
    await treasuryActor(tx, userId, branchId);
    const existing = await tx.cashBox.findFirst({ where: { branchId, currency, kind: 'CHEQUE_WALLET' }, orderBy: { id: 'asc' } });
    if (existing) {
      if (!existing.isActive) throw new ValidationError('The cheque wallet is inactive; ask an admin to reactivate it');
      return existing;
    }
    const hash = treasuryFingerprint({ branchId, currency, purpose: 'CHEQUE_WALLET' });
    const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    return tx.cashBox.upsert({ where: { id }, create: { id, branchId, name: `Cheque wallet ${currency}`, kind: 'CHEQUE_WALLET', currency,
      openedAt: new Date(), openedById: userId }, update: {} }).catch(error => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw treasuryConcurrent();
      throw error;
    });
  }

  static async receiveChequePayment(tx: TreasuryTx, payment: Payment, walletId: string, details: ChequeDetails,
    options: { boxId?: string; enforceStaffDate?: boolean; correctingUserId?: string } = {}) {
    const actor = await treasuryActor(tx, options.correctingUserId ?? payment.createdById, payment.branchId);
    const date = prismaDateToBusinessDate(payment.paymentDate);
    if (options.enforceStaffDate ?? true) staffPaymentDate(actor, date);
    if (options.boxId && options.boxId !== walletId) throw new ValidationError('Customer cheques belong in the cheque wallet until clearing');
    const wallet = await activeBox(tx, walletId, payment.branchId, payment.currency);
    if (wallet.kind !== 'CHEQUE_WALLET') throw new ValidationError('A received cheque requires a cheque wallet');
    return postTreasuryVoucher(tx, { sourceType: 'CUSTOMER_PAYMENT', sourceId: payment.id, sourceRevision: payment.treasuryRevision,
      userId: actor.id, branchId: payment.branchId, type: 'RECEIPT', sourceDirection: 'IN', toBoxId: wallet.id, amount: payment.totalAmount,
      currency: payment.currency, exchangeRate: payment.exchangeRate, baseUsd: payment.baseAmount, businessDate: date,
      details: { cheque: { ...details } } });
  }

  static async depositReceivedCheque(tx: TreasuryTx, input: { userId: string; branchId: string; chequeId: string; walletBoxId: string; bankBoxId: string;
    amount: Prisma.Decimal; currency: Currency; exchangeRate: Prisma.Decimal; businessDate: string }) {
    await treasuryActor(tx, input.userId, input.branchId);
    await treasuryAdmin(tx, input.userId, 'DEPOSIT_CUSTOMER_CHEQUE', input.chequeId);
    const from = await activeBox(tx, input.walletBoxId, input.branchId, input.currency), to = await activeBox(tx, input.bankBoxId, input.branchId, input.currency);
    if (from.kind !== 'CHEQUE_WALLET' || to.kind !== 'BANK') throw new ValidationError('Deposit a cheque from its wallet into a bank box of the same currency');
    return postTreasuryVoucher(tx, { ...input, sourceType: 'CHEQUE_DEPOSIT', sourceId: input.chequeId, type: 'TRANSFER', sourceDirection: 'TRANSFER',
      fromBoxId: from.id, toBoxId: to.id, status: 'PENDING', requireCashOnHand: true });
  }

  static async decideChequeDeposit(tx: TreasuryTx, input: { branchId: string; userId: string; voucherId: string; decision: 'CONFIRM' | 'REJECT'; businessDate: string; reason?: string }) {
    await treasuryActor(tx, input.userId, input.branchId);
    await treasuryAdmin(tx, input.userId, 'DECIDE_CHEQUE_DEPOSIT', input.voucherId);
    const voucher = await tx.treasuryVoucher.findFirst({ where: { id: input.voucherId, branchId: input.branchId, sourceType: 'CHEQUE_DEPOSIT', type: 'TRANSFER', status: 'PENDING' } });
    if (!voucher?.fromBoxId || !voucher.toBoxId) throw new AppError('Pending cheque deposit not found', 409, 'CHEQUE_STATE_CONFLICT');
    const from = await tx.cashBox.findUniqueOrThrow({ where: { id: voucher.fromBoxId } }), to = await tx.cashBox.findUniqueOrThrow({ where: { id: voucher.toBoxId } });
    if (from.kind !== 'CHEQUE_WALLET' || to.kind !== 'BANK') throw new ValidationError('Only wallet-to-bank cheque deposits use this decision path');
    return finalizePendingTransfer(tx, voucher, from, to, input.userId, input.decision, input.reason, input.businessDate);
  }

  static async receive(tx: TreasuryTx, input: TreasuryReceipt) {
    const actor = await treasuryActor(tx, input.userId, input.branchId);
    if (input.enforceStaffDate) staffPaymentDate(actor, input.businessDate);
    if (input.boxId && actor.role !== 'ADMIN') throw new AuthorizationError('Only administrators may choose another cash box');
    const fingerprint = movementFingerprint(input, { type: 'RECEIPT', method: input.method, chosenBox: input.boxId ?? null });
    const replay = await replayVoucher(tx, input, 'IN', fingerprint);
    if (replay) return replay;
    let box;
    if (input.method === PaymentMethod.CASH) {
      box = await this.custody(tx, actor, input.branchId, input.currency);
      if (input.boxId && input.boxId !== box.id) throw new ValidationError('Cash receipts belong in the receiving user custody until handover');
    } else if (input.method === PaymentMethod.CARD || input.method === PaymentMethod.BANK_TRANSFER || input.method === PaymentMethod.CHECK) {
      if (input.boxId) { await treasuryAdmin(tx, actor.id, 'TREASURY_CHOOSE_BANK', input.boxId); box = await activeBox(tx, input.boxId, input.branchId, input.currency); }
      else box = await this.bank(tx, input.branchId, input.currency);
      if (box.kind !== 'BANK') throw new ValidationError('Card, cheque and bank-transfer receipts require a bank box');
    } else if (actor.role === 'ADMIN') {
      await treasuryAdmin(tx, actor.id, 'TREASURY_CHOOSE_RECEIPT_BOX', input.boxId);
      if (!input.boxId) throw new ValidationError('Choose a box for an OTHER payment / اختر صندوقًا لطريقة الدفع الأخرى');
      box = await activeBox(tx, input.boxId, input.branchId, input.currency);
    } else box = await this.custody(tx, actor, input.branchId, input.currency);
    if (box.kind === 'CHEQUE_WALLET') throw new ValidationError('Use cheque register actions for a cheque wallet');
    const businessDate = input.currentDateIfClosed && box.closedThrough && input.businessDate <= prismaDateToBusinessDate(box.closedThrough) ? todayInBusinessTimezone() : input.businessDate;
    return postTreasuryVoucher(tx, { ...input, businessDate, type: 'RECEIPT', sourceDirection: 'IN', toBoxId: box.id, fingerprint });
  }

  static async pay(tx: TreasuryTx, input: TreasuryPayment) {
    const actor = await treasuryActor(tx, input.userId, input.branchId);
    if (input.sourceType === 'SUPPLIER_PAYMENT') await treasuryAdmin(tx, actor.id, 'TREASURY_SUPPLIER_PAYMENT', input.sourceId);
    if (input.boxId && actor.role !== 'ADMIN') throw new AuthorizationError('Only administrators may choose another cash box');
    if ((input.method === 'CASH_USD' && input.currency !== 'USD') || (input.method === 'CASH_LBP' && input.currency !== 'LBP')) throw new ValidationError('Cash payment method must match its currency');
    const fingerprint = movementFingerprint(input, { type: 'PAYMENT', method: input.method, chosenBox: input.boxId ?? null });
    const replay = await replayVoucher(tx, input, 'OUT', fingerprint);
    if (replay) return replay;
    let box;
    if (input.boxId) { await treasuryAdmin(tx, actor.id, 'TREASURY_CHOOSE_PAYMENT_BOX', input.boxId); box = await activeBox(tx, input.boxId, input.branchId, input.currency); }
    else if (input.method === 'BANK_TRANSFER' || input.method === 'CHEQUE') box = await this.bank(tx, input.branchId, input.currency);
    else box = await this.custody(tx, actor, input.branchId, input.currency);
    if ((input.method === 'BANK_TRANSFER' || input.method === 'CHEQUE') && box.kind !== 'BANK') throw new ValidationError('Bank payments and cheques require a bank box');
    if (input.sourceType === 'CUSTOMER_REFUND' && box.kind !== 'CUSTODY' && box.kind !== 'BRANCH_CASH') throw new ValidationError('Cash refunds require custody or a branch cash box');
    if (input.sourceType === 'CUSTOMER_REFUND' && box.kind === 'CUSTODY' && box.ownerUserId !== actor.id) throw new ValidationError('Pay a cash refund from your own custody or an admin-selected branch cash box');
    if (box.kind === 'CHEQUE_WALLET') throw new ValidationError('Use cheque register actions for a cheque wallet');
    const businessDate = input.currentDateIfClosed && box.closedThrough && input.businessDate <= prismaDateToBusinessDate(box.closedThrough) ? todayInBusinessTimezone() : input.businessDate;
    return postTreasuryVoucher(tx, { ...input, businessDate, type: 'PAYMENT', sourceDirection: 'OUT', fromBoxId: box.id, fingerprint,
      requireCashOnHand: Boolean(input.requireCashOnHand) || box.kind === 'CUSTODY',
      custodyCashMessage: actor.role === 'ADMIN' ? ADMIN_CUSTODY_CASH_MESSAGE : undefined });
  }
}

/**
 * The owner hears about every customer payment taken by someone else: who paid, how much,
 * and which box holds it. Inside the payment's transaction; one per payment and admin.
 */
export async function notifyPaymentRecorded(tx: TreasuryTx, payment: Payment, voucher: unknown) {
  const boxId = (voucher as { toBoxId?: string | null; walletBoxId?: string | null } | null)?.toBoxId ?? null;
  const [customer, actor, box, branch] = await Promise.all([
    payment.customerId ? tx.customer.findUnique({ where: { id: payment.customerId }, select: { name: true } }) : null,
    tx.user.findUnique({ where: { id: payment.createdById }, select: { fullName: true } }),
    boxId ? tx.cashBox.findUnique({ where: { id: boxId }, select: { name: true } }) : null,
    tx.branch.findUnique({ where: { id: payment.branchId }, select: { name: true } }),
  ]);
  await NotificationsService.notify(tx, await NotificationsService.adminIds(tx), {
    // Who paid and how much, in the currency paid: "Ahmad Khalil paid $150.00 · Barja".
    kind: 'PAYMENT_RECORDED', title: customerPaidTitle({ customerName: customer?.name, amount: payment.totalAmount, currency: payment.currency, branchName: branch?.name }),
    body: [box ? `Into ${box.name}` : payment.paymentMethod === 'CHECK' ? 'Cheque' : null, actor ? `by ${actor.fullName}` : null].filter(Boolean).join(' · ') || null,
    amount: payment.totalAmount.toFixed(2), currency: payment.currency, branchId: payment.branchId,
    entityType: 'customer', entityId: payment.customerId ?? payment.id,
    route: payment.customerId ? customerRoute(payment.customerId) : '/ledger?view=payments',
    dedupeKey: `payment:${payment.id}`,
  }, { except: payment.createdById });
}

import { FinancialCorrectionSourceScreen, type ChequeStatus, type Payment, type Prisma } from '@prisma/client';
import { AppError, AuthorizationError, NotFoundError, ValidationError } from '../../lib/errors';
import type { BranchScope } from '../branches/branch-scope';
import { businessDateToPrisma, parseBusinessDate, prismaDateToBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import { PaymentsService } from '../financial/payments/payments.service';
import { chequeIdentity, parseChequeDetails, type ChequeDetails } from './cheque-validation';
import { treasuryActor, treasuryAdmin, treasuryConcurrent, type TreasuryTx } from './treasury-policy';
import { treasuryReadContext } from './treasury-reads';
import { TreasuryService } from './treasury.service';
import { recordExpense } from './expenses';

async function duplicateReason(tx: TreasuryTx, branchId: string, direction: 'IN' | 'OUT', details: ChequeDetails) {
  const duplicateKey = chequeIdentity(details);
  const duplicate = await tx.cheque.findFirst({ where: { branchId, direction, duplicateKey }, select: { id: true } });
  if (duplicate && !details.duplicateReason?.trim()) throw new AppError('This cheque number and bank already exist in this branch. Explain the duplicate to continue.', 409, 'CHEQUE_DUPLICATE_REASON_REQUIRED');
  return duplicateKey;
}

export async function recordReceivedCheque(tx: TreasuryTx, payment: Payment, value: ChequeDetails | undefined,
  options: { boxId?: string; enforceStaffDate?: boolean; correctingUserId?: string } = {}) {
  await treasuryActor(tx, options.correctingUserId ?? payment.createdById, payment.branchId);
  const details = parseChequeDetails(value);
  const previous = await tx.cheque.findUnique({ where: { paymentId: payment.id } });
  if (previous) {
    if (previous.number !== details.number || previous.bankName !== details.bankName || previous.partyName !== details.partyName
      || prismaDateToBusinessDate(previous.issueDate) !== details.issueDate || prismaDateToBusinessDate(previous.dueDate) !== details.dueDate
      || previous.duplicateReason !== (details.duplicateReason?.trim() || null)) throw new AppError('This payment has different cheque details', 409, 'IDEMPOTENCY_CONFLICT');
    return tx.treasuryVoucher.findFirstOrThrow({ where: { sourceType: 'CUSTOMER_PAYMENT', sourceId: payment.id, sourceRevision: payment.treasuryRevision, type: 'RECEIPT' } });
  }
  const duplicateKey = await duplicateReason(tx, payment.branchId, 'IN', details);
  const wallet = await TreasuryService.chequeWallet(tx, payment.branchId, payment.currency, payment.createdById);
  const voucher = await TreasuryService.receiveChequePayment(tx, payment, wallet.id, details, options);
  await tx.cheque.create({ data: { branchId: payment.branchId, direction: 'IN', status: 'ON_HAND', ...details,
    issueDate: businessDateToPrisma(details.issueDate), dueDate: businessDateToPrisma(details.dueDate), duplicateReason: details.duplicateReason?.trim() || null,
    duplicateKey, amount: payment.totalAmount, currency: payment.currency, customerId: payment.customerId, paymentId: payment.id,
    walletBoxId: wallet.id, createdById: payment.createdById, history: { create: { toStatus: 'ON_HAND', businessDate: payment.paymentDate, changedById: payment.createdById } } } });
  return voucher;
}

export interface IncomingChequeDecision {
  branchId: string; userId: string; chequeId: string; businessDate: string; action: 'DEPOSIT' | 'CLEAR' | 'BOUNCE' | 'RETURN';
  bankBoxId?: string; reason?: string; bankFee?: { amount: string; boxId: string; note?: string };
}

export async function decideIncomingCheque(tx: TreasuryTx, input: IncomingChequeDecision) {
  await treasuryActor(tx, input.userId, input.branchId);
  await treasuryAdmin(tx, input.userId, 'DECIDE_INCOMING_CHEQUE', input.chequeId);
  const cheque = await tx.cheque.findFirst({ where: { id: input.chequeId, branchId: input.branchId, direction: 'IN' }, include: { payment: true } });
  if (!cheque?.payment || !cheque.walletBoxId) throw new NotFoundError('Received cheque not found');
  const date = parseBusinessDate(input.businessDate);
  const allowed = input.action === 'DEPOSIT' || input.action === 'RETURN' ? cheque.status === 'ON_HAND'
    : input.action === 'CLEAR' ? cheque.status === 'DEPOSITED' : ['ON_HAND', 'DEPOSITED'].includes(cheque.status);
  if (!allowed) throw new AppError('This action is not available for the cheque status', 409, 'CHEQUE_STATE_CONFLICT');
  const reason = input.reason?.trim();
  if (['BOUNCE', 'RETURN'].includes(input.action) && !reason) throw new ValidationError('A cheque reversal reason is required');
  if (input.bankFee && input.action !== 'BOUNCE') throw new ValidationError('A bank fee is only recorded for a bounced cheque');
  const target: ChequeStatus = ({ DEPOSIT: 'DEPOSITED', CLEAR: 'CLEARED', BOUNCE: 'BOUNCED', RETURN: 'RETURNED_TO_CUSTOMER' } as const)[input.action];
  const changed = await tx.cheque.updateMany({ where: { id: cheque.id, version: cheque.version, status: cheque.status }, data: { status: target, version: { increment: 1 } } });
  if (changed.count !== 1) throw treasuryConcurrent();
  const data: Prisma.ChequeUncheckedUpdateInput = {};
  if (input.action === 'DEPOSIT') {
    if (!input.bankBoxId) throw new ValidationError('Choose the bank box for this deposit');
    const voucher = await TreasuryService.depositReceivedCheque(tx, { userId: input.userId, branchId: input.branchId, chequeId: cheque.id,
      walletBoxId: cheque.walletBoxId, bankBoxId: input.bankBoxId, amount: cheque.amount, currency: cheque.currency,
      exchangeRate: cheque.payment.exchangeRate, businessDate: date });
    data.bankBoxId = input.bankBoxId; data.depositVoucherId = voucher.id;
  } else if (input.action === 'CLEAR') {
    if (!cheque.depositVoucherId) throw new ValidationError('The cheque deposit voucher is missing');
    const voucher = await TreasuryService.decideChequeDeposit(tx, { ...input, voucherId: cheque.depositVoucherId, decision: 'CONFIRM' });
    data.clearingVoucherId = voucher.id;
  } else {
    if (cheque.depositVoucherId) await TreasuryService.decideChequeDeposit(tx, { ...input, voucherId: cheque.depositVoucherId, decision: 'REJECT', reason });
    await PaymentsService.voidPayment(cheque.payment.id, { reason: reason!, sourceScreen: FinancialCorrectionSourceScreen.API },
      { userId: input.userId, role: 'ADMIN' }, { mode: 'single', branchIds: [input.branchId] }, { tx, chequeId: cheque.id });
    if (input.bankFee) {
      const category = await tx.expenseCategory.findUniqueOrThrow({ where: { seedKey: 'bank_fees' } });
      const fee = await recordExpense(tx, { branchId: input.branchId, userId: input.userId, categoryId: category.id, boxId: input.bankFee.boxId,
        amount: input.bankFee.amount, currency: cheque.currency, businessDate: date, note: input.bankFee.note?.trim() || `Bank fee for cheque ${cheque.number}: ${reason}`,
        requestId: cheque.id });
      data.bankFeeExpenseId = fee.id;
    }
  }
  await tx.chequeStatusChange.create({ data: { chequeId: cheque.id, fromStatus: cheque.status, toStatus: target,
    businessDate: businessDateToPrisma(date), reason: reason || null, changedById: input.userId } });
  return tx.cheque.update({ where: { id: cheque.id }, data });
}

export async function listCheques(tx: TreasuryTx, userId: string, scope: BranchScope,
  query: { direction?: 'IN' | 'OUT'; status?: ChequeStatus; view?: 'DUE_WEEK' | 'OVERDUE' | 'UNDEPOSITED' } = {}) {
  const { actor, branchIds } = await treasuryReadContext(tx, userId, scope);
  if (actor.role !== 'ADMIN') throw new AuthorizationError('Only administrators may view the cheque register');
  const today = todayInBusinessTimezone(), end = businessDateToPrisma(today); end.setUTCDate(end.getUTCDate() + 7);
  const active: ChequeStatus[] = ['ON_HAND', 'DEPOSITED', 'ISSUED'];
  return tx.cheque.findMany({ where: { branchId: { in: branchIds }, ...(query.direction ? { direction: query.direction } : {}),
    ...(query.status ? { status: query.status } : {}), ...(query.view === 'UNDEPOSITED' ? { direction: 'IN', status: 'ON_HAND' } : {}),
    ...(query.view === 'DUE_WEEK' ? { status: { in: active }, dueDate: { gte: businessDateToPrisma(today), lte: end } } : {}),
    ...(query.view === 'OVERDUE' ? { status: { in: active }, dueDate: { lt: businessDateToPrisma(today) } } : {}),
  }, include: { branch: { select: { name: true } }, customer: { select: { name: true } }, supplier: { select: { name: true } },
    history: { include: { changedBy: { select: { fullName: true } } }, orderBy: { changedAt: 'asc' } } },
  orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }] });
}

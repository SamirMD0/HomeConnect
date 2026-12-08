import { Currency, PaymentMethod, Prisma, type Payment, type SupplierPaymentMethod } from '@prisma/client';
import { AuthorizationError, ValidationError } from '../../lib/errors';
import { activeBox, movementFingerprint, postTreasuryVoucher, replayVoucher, type TreasuryMovement } from './treasury-posting';
import { staffPaymentDate, treasuryActor, treasuryAdmin, treasuryConcurrent, type TreasuryActor, type TreasuryTx } from './treasury-policy';
import { prismaDateToBusinessDate } from '../financial/domain/business-date';

export interface TreasuryReceipt extends TreasuryMovement {
  method: PaymentMethod;
  boxId?: string;
  enforceStaffDate?: boolean;
}

export interface TreasuryPayment extends TreasuryMovement {
  method: SupplierPaymentMethod;
  boxId?: string;
  requireCashOnHand?: boolean;
}

export class TreasuryService {
  static async receivePayment(tx: TreasuryTx, payment: Payment, options: { boxId?: string; enforceStaffDate?: boolean } = {}) {
    if (payment.treasuryExcludedReason) return null;
    return this.receive(tx, { sourceType: 'CUSTOMER_PAYMENT', sourceId: payment.id, sourceRevision: payment.treasuryRevision,
      branchId: payment.branchId, userId: payment.createdById, amount: payment.totalAmount, currency: payment.currency,
      exchangeRate: payment.exchangeRate, baseUsd: payment.baseAmount, businessDate: prismaDateToBusinessDate(payment.paymentDate),
      method: payment.paymentMethod, boxId: options.boxId, enforceStaffDate: options.enforceStaffDate ?? true });
  }

  static async custody(tx: TreasuryTx, actor: TreasuryActor, branchId: string, currency: Currency) {
    const box = await tx.cashBox.upsert({ where: { ownerUserId_branchId_currency: { ownerUserId: actor.id, branchId, currency } },
      create: { ownerUserId: actor.id, branchId, currency, kind: 'CUSTODY', name: `${actor.fullName.slice(0, 140)} · ${currency}` }, update: {},
    }).catch(error => { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw treasuryConcurrent(); throw error; });
    if (!box.isActive) throw new ValidationError('Your custody box is inactive. Ask an admin to reactivate it.');
    return box;
  }

  static async bank(tx: TreasuryTx, branchId: string, currency: Currency) {
    const box = await tx.cashBox.findFirst({ where: { branchId, currency, kind: 'BANK', isActive: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    if (!box) throw new ValidationError(`No active ${currency} bank box in this branch. Ask an admin to create one. / لا يوجد صندوق مصرفي نشط بهذه العملة. اطلب من المسؤول إنشاءه.`);
    return box;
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
    return postTreasuryVoucher(tx, { ...input, type: 'RECEIPT', sourceDirection: 'IN', toBoxId: box.id, fingerprint });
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
    return postTreasuryVoucher(tx, { ...input, type: 'PAYMENT', sourceDirection: 'OUT', fromBoxId: box.id, fingerprint,
      requireCashOnHand: Boolean(input.requireCashOnHand) || (input.sourceType === 'CUSTOMER_REFUND' && box.kind === 'CUSTODY') });
  }
}

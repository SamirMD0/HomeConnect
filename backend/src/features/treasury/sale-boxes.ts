import { type CashBox, type Currency, type Payment } from '@prisma/client';
import { AuthorizationError, ValidationError } from '../../lib/errors';
import { prismaDateToBusinessDate } from '../financial/domain/business-date';
import { movementFingerprint, postTreasuryVoucher, replayVoucher } from './treasury-posting';
import { treasuryActor, treasuryAdmin, type TreasuryActor, type TreasuryTx } from './treasury-policy';
import { notifyPaymentRecorded, TreasuryService } from './treasury.service';

/**
 * M10 New sale: the box every sale payment lands in. The funds-box rules stay:
 * - Cash: the cashier's own custody box (the default), or a branch cash box the
 *   cashier keeps. An admin may pick any active branch cash box. Never a bank.
 * - Card and bank transfer: a bank box. Only an admin picks which one.
 * - Cheque: the branch cheque wallet (M2), never chosen.
 * Only active boxes of the selling branch in the payment's currency qualify.
 */
export type SalePaymentMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'CHECK';
export interface SaleBoxOption { id: string; name: string; kind: CashBox['kind']; currency: Currency; isDefault: boolean }

const NO_CASH_BOX = 'No cash box is open for you in this branch and currency. Ask an admin. / لا يوجد صندوق نقدي متاح لك في هذا الفرع وبهذه العملة. اطلب من المسؤول.';

async function cashBoxes(tx: TreasuryTx, actor: TreasuryActor, branchId: string, currency: Currency) {
  const custody = await tx.cashBox.findUnique({ where: { ownerUserId_branchId_currency: { ownerUserId: actor.id, branchId, currency } } });
  const branchCash = await tx.cashBox.findMany({ where: { branchId, currency, kind: 'BRANCH_CASH', isActive: true,
    ...(actor.role === 'ADMIN' ? {} : { keepers: { some: { userId: actor.id } } }) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  // A custody box that does not exist yet is created on the first receipt, open at zero.
  const ownUsable = !custody || custody.isActive;
  return { custody, ownUsable, branchCash };
}

/** The boxes this user may choose for one payment, default first. Never empty: refused instead. */
export async function saleBoxOptions(tx: TreasuryTx, userId: string, branchId: string, currency: Currency, method: SalePaymentMethod): Promise<SaleBoxOption[]> {
  const actor = await treasuryActor(tx, userId, branchId);
  if (method === 'CHECK') {
    const wallet = await tx.cashBox.findFirst({ where: { branchId, currency, kind: 'CHEQUE_WALLET' }, orderBy: { id: 'asc' } });
    if (wallet && !wallet.isActive) throw new ValidationError('The cheque wallet is inactive; ask an admin to reactivate it');
    return [{ id: wallet?.id ?? `cheque-wallet:${branchId}:${currency}`, name: wallet?.name ?? `Cheque wallet ${currency}`, kind: 'CHEQUE_WALLET', currency, isDefault: true }];
  }
  if (method === 'CARD' || method === 'BANK_TRANSFER') {
    const banks = await tx.cashBox.findMany({ where: { branchId, currency, kind: 'BANK', isActive: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    if (!banks.length) throw new ValidationError(`No active ${currency} bank box in this branch. Ask an admin to create one. / لا يوجد صندوق مصرفي نشط بهذه العملة. اطلب من المسؤول إنشاءه.`);
    const offered = actor.role === 'ADMIN' ? banks : banks.slice(0, 1);
    return offered.map((box, index) => ({ id: box.id, name: box.name, kind: box.kind, currency, isDefault: index === 0 }));
  }
  const { custody, ownUsable, branchCash } = await cashBoxes(tx, actor, branchId, currency);
  const options: SaleBoxOption[] = [];
  if (ownUsable) options.push({ id: custody?.id ?? `custody:${actor.id}:${branchId}:${currency}`, name: custody?.name ?? `${actor.fullName.slice(0, 140)} · ${currency}`, kind: 'CUSTODY', currency, isDefault: true });
  for (const box of branchCash) options.push({ id: box.id, name: box.name, kind: box.kind, currency, isDefault: !options.length });
  if (!options.length) throw new ValidationError(NO_CASH_BOX);
  return options;
}

/** The real box for a payment: the chosen one when allowed, else the default. */
export async function resolveSaleBox(tx: TreasuryTx, userId: string, branchId: string, currency: Currency, method: SalePaymentMethod, boxId?: string | null): Promise<CashBox> {
  const actor = await treasuryActor(tx, userId, branchId);
  if (method === 'CHECK') {
    const wallet = await TreasuryService.chequeWallet(tx, branchId, currency, userId);
    if (boxId && boxId !== wallet.id && !boxId.startsWith('cheque-wallet:')) throw new ValidationError('Customer cheques belong in the cheque wallet until clearing');
    return wallet;
  }
  if (method === 'CARD' || method === 'BANK_TRANSFER') {
    const fallback = await TreasuryService.bank(tx, branchId, currency);
    // `bank-default:` is the phone's name for the PC's default bank box (it cannot tell which is first).
    if (!boxId || boxId === fallback.id || boxId.startsWith('bank-default:')) return fallback;
    if (actor.role !== 'ADMIN') throw new AuthorizationError('Only an admin may choose another bank box');
    await treasuryAdmin(tx, actor.id, 'TREASURY_CHOOSE_BANK', boxId);
    const box = await tx.cashBox.findFirst({ where: { id: boxId, branchId, currency, isActive: true } });
    if (!box || box.kind !== 'BANK') throw new ValidationError('Card and bank-transfer payments need an active bank box of the selling branch in the payment currency');
    return box;
  }
  const { custody, ownUsable, branchCash } = await cashBoxes(tx, actor, branchId, currency);
  const ownChosen = !boxId || boxId === custody?.id || boxId.startsWith(`custody:${actor.id}:`);
  if (ownChosen && ownUsable) return TreasuryService.custody(tx, actor, branchId, currency);
  if (ownChosen && !boxId && branchCash.length) return branchCash[0];
  if (ownChosen) throw new ValidationError(custody && !custody.isActive ? 'Your custody box is inactive. Choose a branch cash box or ask an admin.' : NO_CASH_BOX);
  const box = branchCash.find((candidate) => candidate.id === boxId);
  if (!box) throw new ValidationError('Cash goes into your own box or a branch cash box you keep, in the selling branch and the payment currency. / النقد يدخل صندوقك أو صندوق الفرع الذي تتولاه، في فرع البيع وبعملة الدفعة.');
  return box;
}

/**
 * Posts a sale payment's receipt into the resolved box. Same voucher, replay and
 * closed-day rules as TreasuryService.receive (a closed day is refused); only
 * the box choice differs. The owner hears about it the same way.
 */
export async function receiveSalePayment(tx: TreasuryTx, payment: Payment, box: CashBox) {
  if (box.kind === 'CHEQUE_WALLET') throw new ValidationError('Use cheque register actions for a cheque wallet');
  if (box.branchId !== payment.branchId || box.currency !== payment.currency || !box.isActive) throw new ValidationError('The payment box must be active, in the selling branch and in the payment currency');
  const cardLike = payment.paymentMethod === 'CARD' || payment.paymentMethod === 'BANK_TRANSFER';
  if (cardLike !== (box.kind === 'BANK')) throw new ValidationError(cardLike ? 'Card and bank-transfer payments go to a bank box' : 'Cash goes to a cash box, never a bank box');
  const input = { sourceType: 'CUSTOMER_PAYMENT', sourceId: payment.id, sourceRevision: payment.treasuryRevision, branchId: payment.branchId,
    userId: payment.createdById, amount: payment.totalAmount, currency: payment.currency, exchangeRate: payment.exchangeRate,
    baseUsd: payment.baseAmount, businessDate: prismaDateToBusinessDate(payment.paymentDate) };
  const fingerprint = movementFingerprint(input, { type: 'RECEIPT', method: payment.paymentMethod, chosenBox: box.id, sale: true });
  const replay = await replayVoucher(tx, input, 'IN', fingerprint);
  if (replay) return replay;
  const voucher = await postTreasuryVoucher(tx, { ...input, type: 'RECEIPT', sourceDirection: 'IN', toBoxId: box.id, fingerprint });
  await notifyPaymentRecorded(tx, payment, voucher);
  return voucher;
}

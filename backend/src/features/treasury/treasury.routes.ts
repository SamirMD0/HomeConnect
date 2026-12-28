import { Router, raw, type Request } from 'express';
import { z } from 'zod';
import { AuthenticationError, AuthorizationError, ValidationError } from '../../lib/errors';
import { databaseUuidSchema } from '../../validators/database-uuid';
import { userTextSchema } from '../../validators/user-text';
import { parseBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import { treasuryActor, treasuryAdmin } from './treasury-policy';
import { badges, boxStatement, dailyCloses, destinations, handovers, listBoxes, shortages, treasuryReadContext, visibleBox, voucherDetail } from './treasury-reads';
import { TreasuryService } from './treasury.service';
import { closeDaysMatched } from './treasury-close';
import { treasuryBalances, treasuryHistory, treasuryMovements, treasuryReconciliation } from './treasury-reports';
import { expenseReadWhere, listExpenseCategories, listExpenses, pageExpenses, recordExpense, reverseExpense, saveExpenseCategory } from './expenses';
import { getExpensePhoto, storeExpensePhoto } from './expense-photo';
import { chequePhotoSide, getChequePhoto, storeChequePhoto } from './cheque-photo';
import { NotFoundError } from '../../lib/errors';
import { RECEIPT_LIMITS } from '../suppliers/receipts/receipts.service';
import { decideCheque, listCheques, pageCheques, readCheque } from './cheques';
import { CollectionsService } from '../financial/collections/collections.service';
import { listCurrencyExchanges, pageCurrencyExchanges, recordCurrencyExchange, reverseCurrencyExchange } from './currency-exchanges';
import { applyCustomerAdvance, customerAdvanceBalances, customerAdvanceTargets, recordCustomerAdvance, refundCustomerAdvance } from './customer-advances';
import { chequeDetailsSchema } from './cheque-validation';
import { depositsRoutes } from './deposits/deposits.routes';
import { endpoint } from './treasury-endpoint';
import { AUTO_NOTE, noteSchema, optionalNote } from '../../lib/automatic-notes';

const uuid = databaseUuidSchema();
const money = z.string().trim().regex(/^-?(?:0|[1-9]\d*)(?:\.\d{1,2})?$/, 'Enter an exact decimal amount');
const date = z.string().refine(value => { try { parseBusinessDate(value); return true; } catch { return false; } }, 'Use a valid YYYY-MM-DD business date');
const businessDate = date.default(() => todayInBusinessTimezone());
const typedReason = userTextSchema({ field: 'Reason', max: 1000 });
const boxFields = { name: userTextSchema({ field: 'Box name', min: 1, max: 160 }), kind: z.enum(['BRANCH_CASH', 'BANK']), currency: z.enum(['USD', 'LBP']), allowNegative: z.boolean().optional() };
const createBoxSchema = z.object(boxFields).strict().refine(value => !value.allowNegative || value.kind === 'BANK', { message: 'Only bank boxes may allow overdraft', path: ['allowNegative'] });
const updateBoxSchema = z.object({ name: boxFields.name.optional(), isActive: z.boolean().optional(), allowNegative: z.boolean().optional() }).strict().refine(value => Object.keys(value).length > 0, 'Choose a field to update');
const transferSchema = z.object({ fromBoxId: uuid, toBoxId: uuid, amount: money, businessDate, requestId: uuid, reason: optionalNote(typedReason) }).strict();
const countSchema = z.object({ countedBalance: money, businessDate, reason: optionalNote(typedReason), expectedVersion: z.number().int().nonnegative().optional() }).strict();
export const boxAdjustmentSchema = z.object({ amount: money, businessDate, requestId: uuid, reason: noteSchema(AUTO_NOTE.boxAdjusted, typedReason) }).strict();
export const handoverRejectSchema = z.object({ reason: noteSchema(AUTO_NOTE.handoverRejected, typedReason) }).strict().prefault({});
export const shortageWriteOffSchema = z.object({ businessDate, reason: noteSchema(AUTO_NOTE.shortageWrittenOff, typedReason) }).strict();
export const advanceRefundSchema = z.object({ amount: money, requestId: uuid, boxId: uuid, businessDate, reason: noteSchema(AUTO_NOTE.depositRefunded, typedReason) }).strict();
const settlementSchema = z.object({ businessDate, method: z.enum(['CASH', 'CARD', 'BANK_TRANSFER', 'CHECK', 'OTHER']), boxId: uuid.optional() }).strict();
const statementSchema = z.object({ from: date.optional(), to: date.optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(50) }).strict();
const id = (req: Request, name: string) => uuid.parse(req.params[name]);
const paging = { page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(100).default(10) };
const note = optionalNote(typedReason);
export const treasuryRoutes = Router();
treasuryRoutes.use('/deposits', depositsRoutes);
treasuryRoutes.get('/customers/:customerId/advances', endpoint((req, tx, c) => customerAdvanceBalances(tx, id(req, 'customerId'), c.userId, c.scope)));
treasuryRoutes.get('/customers/:customerId/advance-targets', endpoint((req, tx, c) => customerAdvanceTargets(tx, id(req, 'customerId'), c.userId, c.scope)));
treasuryRoutes.post('/customers/:customerId/advances', endpoint((req, tx, c) => recordCustomerAdvance(tx, {
  ...z.object({ amount: money, currency: z.enum(['USD', 'LBP']), businessDate, paymentMethod: z.enum(['CASH', 'CARD', 'BANK_TRANSFER', 'CHECK', 'OTHER']),
    requestId: uuid, boxId: uuid.optional(), note, cheque: chequeDetailsSchema.optional(), salesOrderId: uuid.optional() }).strict().parse(req.body),
  branchId: c.branchId, userId: c.userId, customerId: id(req, 'customerId') }), true, 201, scope => CollectionsService.refreshAfterPayment(scope)));
treasuryRoutes.post('/customers/:customerId/advances/:advanceId/apply', endpoint((req, tx, c) => applyCustomerAdvance(tx, {
  ...z.object({ amount: money, requestId: uuid, debtId: uuid.optional(), installmentId: uuid.optional(), salesOrderId: uuid.optional() }).strict().parse(req.body),
  branchId: c.branchId, userId: c.userId, customerId: id(req, 'customerId'), advanceId: id(req, 'advanceId') }), true, 200, scope => CollectionsService.refreshAfterPayment(scope)));
treasuryRoutes.post('/customers/:customerId/advances/:advanceId/refund', endpoint((req, tx, c) => refundCustomerAdvance(tx, {
  ...advanceRefundSchema.parse(req.body), branchId: c.branchId,
  userId: c.userId, customerId: id(req, 'customerId'), advanceId: id(req, 'advanceId') }), true));
treasuryRoutes.get('/currency-exchanges', endpoint((req, tx, c) => {
  const { page, pageSize, ...query } = z.object({ from: date.optional(), to: date.optional(), ...paging }).strict().parse(req.query);
  return page ? pageCurrencyExchanges(tx, c.userId, c.scope, { ...query, page, pageSize }) : listCurrencyExchanges(tx, c.userId, c.scope, query);
}));
treasuryRoutes.get('/currency-exchanges/:exchangeId', endpoint(async (req, tx, c) => {
  const [exchange] = await listCurrencyExchanges(tx, c.userId, c.scope, { id: id(req, 'exchangeId') });
  if (!exchange) throw new NotFoundError('Currency exchange not found');
  return exchange;
}));
treasuryRoutes.post('/currency-exchanges', endpoint((req, tx, c) => recordCurrencyExchange(tx, {
  ...z.object({ fromBoxId: uuid, toBoxId: uuid, fromAmount: money, toAmount: money, businessDate, reason: note, requestId: uuid,
    rateUsed: z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/).optional() }).strict().parse(req.body), userId: c.userId, branchId: c.branchId }), true, 201));
treasuryRoutes.post('/currency-exchanges/:exchangeId/reverse', endpoint((req, tx, c) => reverseCurrencyExchange(tx, {
  ...z.object({ reason: note }).strict().parse(req.body), branchId: c.branchId, userId: c.userId, exchangeId: id(req, 'exchangeId') }), true));
const chequeStatuses = z.enum(['ON_HAND', 'DEPOSITED', 'CLEARED', 'BOUNCED', 'RETURNED_TO_CUSTOMER', 'ISSUED', 'CANCELLED']);
treasuryRoutes.get('/cheques', endpoint((req, tx, c) => {
  const { page, pageSize, ...query } = z.object({ direction: z.enum(['IN', 'OUT']).optional(), status: chequeStatuses.optional(),
    view: z.enum(['DUE_WEEK', 'OVERDUE', 'UNDEPOSITED']).optional(), ...paging }).strict().parse(req.query);
  return page ? pageCheques(tx, c.userId, c.scope, { ...query, page, pageSize }) : listCheques(tx, c.userId, c.scope, query);
}));
treasuryRoutes.get('/cheques/:chequeId', endpoint((req, tx, c) => readCheque(tx, c.userId, c.scope, id(req, 'chequeId'))));
treasuryRoutes.post('/cheques/:chequeId/deposit', endpoint((req, tx, c) => decideCheque(tx, {
  ...z.object({ bankBoxId: uuid, businessDate }).strict().parse(req.body), branchId: c.branchId, userId: c.userId, chequeId: id(req, 'chequeId'), action: 'DEPOSIT' }), true));
treasuryRoutes.post('/cheques/:chequeId/clear', endpoint((req, tx, c) => decideCheque(tx, {
  ...z.object({ businessDate, bankBoxId: uuid.optional() }).strict().parse(req.body), branchId: c.branchId, userId: c.userId, chequeId: id(req, 'chequeId'), action: 'CLEAR' }), true));
treasuryRoutes.post('/cheques/:chequeId/bounce', endpoint((req, tx, c) => decideCheque(tx, {
  ...z.object({ businessDate, reason: note, bankFee: z.object({ amount: money, boxId: uuid, note }).strict().optional() }).strict().parse(req.body),
  branchId: c.branchId, userId: c.userId, chequeId: id(req, 'chequeId'), action: 'BOUNCE' }), true, 200, scope => CollectionsService.refreshAfterPayment(scope)));
treasuryRoutes.post('/cheques/:chequeId/return', endpoint((req, tx, c) => decideCheque(tx, {
  ...z.object({ businessDate, reason: note }).strict().parse(req.body), branchId: c.branchId, userId: c.userId, chequeId: id(req, 'chequeId'), action: 'RETURN' }), true, 200, scope => CollectionsService.refreshAfterPayment(scope)));
treasuryRoutes.post('/cheques/:chequeId/cancel', endpoint((req, tx, c) => decideCheque(tx, {
  ...z.object({ businessDate, reason: note }).strict().parse(req.body), branchId: c.branchId, userId: c.userId, chequeId: id(req, 'chequeId'), action: 'CANCEL' }), true));
const photoSide = (req: Request) => chequePhotoSide(z.object({ side: z.enum(['front', 'back']) }).strict().parse(req.query).side);
treasuryRoutes.post('/cheques/:chequeId/photo', raw({ type: RECEIPT_LIMITS.allowedMimes, limit: '8mb' }), async (req, res, next) => {
  try {
    if (!req.user || !req.branchScope) throw new AuthenticationError();
    const side = photoSide(req);
    if (!Buffer.isBuffer(req.body)) throw new ValidationError('Send the cheque photo as image bytes');
    const photo = await storeChequePhoto({ chequeId: id(req, 'chequeId'), userId: req.user.userId, side,
      mime: req.headers['content-type']?.split(';')[0] ?? '', bytes: req.body }, req.branchScope);
    res.status(201).json({ success: true, data: photo });
  } catch (error) { next(error instanceof z.ZodError ? new ValidationError('Choose the cheque side: front or back') : error); }
});
treasuryRoutes.get('/cheques/:chequeId/photo', async (req, res, next) => {
  try {
    if (!req.user || !req.branchScope) throw new AuthenticationError();
    const result = await getChequePhoto(id(req, 'chequeId'), photoSide(req), req.user.userId, req.branchScope);
    res.setHeader('Content-Type', result.photo.mime); res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.send(result.bytes);
  } catch (error) { next(error instanceof z.ZodError ? new ValidationError('Choose the cheque side: front or back') : error); }
});
const categoryNames = { nameEn: userTextSchema({ field: 'English category name', min: 1, max: 160 }), nameAr: userTextSchema({ field: 'Arabic category name', min: 1, max: 160 }) };
const categoryCreate = z.object({ ...categoryNames, kind: z.enum(['EXPENSE', 'OWNER_WITHDRAWAL', 'CAPITAL_IN']).default('EXPENSE'), isActive: z.boolean().optional(), requestId: uuid.optional() }).strict();
const categoryUpdate = z.object({ nameEn: categoryNames.nameEn.optional(), nameAr: categoryNames.nameAr.optional(), isActive: z.boolean().optional() }).strict();
const expenseCreate = z.object({ categoryId: uuid, boxId: uuid, businessDate, amount: money, currency: z.enum(['USD', 'LBP']),
  payee: userTextSchema({ field: 'Payee', max: 160 }).optional().nullable(), note,
  reference: userTextSchema({ field: 'Reference', max: 160 }).optional().nullable(), requestId: uuid }).strict();
treasuryRoutes.get('/expense-categories', endpoint((_req, tx, c) => listExpenseCategories(tx, c.userId, c.scope)));
treasuryRoutes.post('/expense-categories', endpoint(async (req, tx, c) => {
  await treasuryActor(tx, c.userId, c.branchId);
  return saveExpenseCategory(tx, { ...categoryCreate.parse(req.body), userId: c.userId });
}, true, 201));
treasuryRoutes.patch('/expense-categories/:categoryId', endpoint(async (req, tx, c) => {
  await treasuryActor(tx, c.userId, c.branchId);
  return saveExpenseCategory(tx, { ...categoryUpdate.parse(req.body), userId: c.userId, id: id(req, 'categoryId') });
}, true));
treasuryRoutes.get('/expenses', endpoint((req, tx, c) => {
  const { page, pageSize, ...query } = z.object({ from: date.optional(), to: date.optional(), categoryId: uuid.optional(), ...paging }).strict().parse(req.query);
  return page ? pageExpenses(tx, c.userId, c.scope, { ...query, page, pageSize }) : listExpenses(tx, c.userId, c.scope, query);
}));
treasuryRoutes.get('/expenses/:expenseId', endpoint(async (req, tx, c) => {
  const where = await expenseReadWhere(tx, c.userId, c.scope);
  const expense = await tx.expense.findFirst({ where: { AND: [where, { id: id(req, 'expenseId') }] }, include: { category: true,
    createdBy: { select: { fullName: true } }, branch: { select: { name: true } }, photo: { select: { id: true, mime: true } } } });
  if (!expense) throw new NotFoundError('Expense not found');
  const voucher = await tx.treasuryVoucher.findFirst({ where: { sourceType: 'EXPENSE', sourceId: expense.id, type: { in: ['RECEIPT', 'PAYMENT'] } }, select: { fromBoxId: true, toBoxId: true } });
  return { ...expense, boxId: voucher?.fromBoxId ?? voucher?.toBoxId ?? null };
}));
treasuryRoutes.post('/expenses', endpoint((req, tx, c) => recordExpense(tx, { ...expenseCreate.parse(req.body), branchId: c.branchId, userId: c.userId }), true, 201));
treasuryRoutes.post('/expenses/:expenseId/reverse', endpoint((req, tx, c) => reverseExpense(tx, { ...z.object({ reason: note }).strict().parse(req.body),
  branchId: c.branchId, userId: c.userId, expenseId: id(req, 'expenseId') }), true));
treasuryRoutes.post('/expenses/:expenseId/photo', raw({ type: RECEIPT_LIMITS.allowedMimes, limit: '8mb' }), async (req, res, next) => {
  try {
    if (!req.user || !req.branchScope) throw new AuthenticationError();
    if (!Buffer.isBuffer(req.body)) throw new ValidationError('Send the bill photo as image bytes');
    const photo = await storeExpensePhoto({ expenseId: id(req, 'expenseId'), userId: req.user.userId,
      mime: req.headers['content-type']?.split(';')[0] ?? '', bytes: req.body }, req.branchScope);
    res.status(201).json({ success: true, data: photo });
  } catch (error) { next(error); }
});
treasuryRoutes.get('/expenses/:expenseId/photo', async (req, res, next) => {
  try {
    if (!req.user || !req.branchScope) throw new AuthenticationError();
    const result = await getExpensePhoto(id(req, 'expenseId'), req.user.userId, req.branchScope);
    res.setHeader('Content-Type', result.photo.mime); res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.send(result.bytes);
  } catch (error) { next(error); }
});
const period = (req: Request) => z.object({ from: date, to: date }).strict().parse(req.query);
treasuryRoutes.get('/reports/balances', endpoint((_req, tx, c) => treasuryBalances(tx, c.userId, c.scope)));
treasuryRoutes.get('/reports/movements', endpoint((req, tx, c) => treasuryMovements(tx, c.userId, c.scope, period(req))));
treasuryRoutes.get('/reports/reconciliation', endpoint((req, tx, c) => treasuryReconciliation(tx, c.userId, c.scope, period(req))));
treasuryRoutes.get('/reports/shortages', endpoint((req, tx, c) => treasuryHistory(tx, c.userId, c.scope, period(req), 'shortages')));
treasuryRoutes.get('/reports/closes', endpoint((req, tx, c) => treasuryHistory(tx, c.userId, c.scope, period(req), 'closes')));

treasuryRoutes.get('/boxes', endpoint((_req, tx, c) => listBoxes(tx, c.userId, c.scope)));
treasuryRoutes.get('/boxes/:boxId/statement', endpoint((req, tx, c) => {
  const query = statementSchema.parse(req.query);
  if (query.from && query.to && query.from > query.to) throw new ValidationError('The start date must be on or before the end date');
  return boxStatement(tx, c.userId, c.scope, id(req, 'boxId'), query);
}));
treasuryRoutes.get('/vouchers/:voucherId', endpoint((req, tx, c) => voucherDetail(tx, c.userId, c.scope, id(req, 'voucherId'))));
treasuryRoutes.get('/destinations', endpoint((req, tx, c) => destinations(tx, c.userId, c.scope, z.enum(['USD', 'LBP']).default('USD').parse(req.query.currency))));
treasuryRoutes.get('/handovers', endpoint((_req, tx, c) => handovers(tx, c.userId, c.scope)));
treasuryRoutes.get('/badges', endpoint((_req, tx, c) => badges(tx, c.userId, c.scope)));
treasuryRoutes.get('/daily-closes', endpoint((req, tx, c) => dailyCloses(tx, c.userId, c.scope, uuid.optional().parse(req.query.boxId))));
treasuryRoutes.get('/boxes/:boxId/close-preview', endpoint(async (req, tx, c) => {
  const { box } = await visibleBox(tx, c.userId, c.scope, id(req, 'boxId'));
  return TreasuryService.closePreview(tx, { branchId: box.branchId, userId: c.userId, boxId: box.id, businessDate: businessDate.parse(req.query.date) });
}));
treasuryRoutes.get('/shortages', endpoint((req, tx, c) => shortages(tx, c.userId, c.scope, undefined, z.enum(['true', 'false']).default('false').parse(req.query.includeSettled) === 'true')));
treasuryRoutes.get('/shortages/:shortageId', endpoint(async (req, tx, c) => (await shortages(tx, c.userId, c.scope, id(req, 'shortageId')))[0]));
treasuryRoutes.get('/keeper-candidates', endpoint(async (_req, tx, c) => {
  const { actor, branchIds } = await treasuryReadContext(tx, c.userId, c.scope);
  if (actor.role !== 'ADMIN') throw new AuthorizationError();
  const [grants, admins] = await Promise.all([
    tx.userBranchAccess.findMany({ where: { branchId: { in: branchIds }, user: { isActive: true, deletedAt: null } }, select: { user: { select: { id: true, fullName: true, username: true } } } }),
    tx.user.findMany({ where: { role: 'ADMIN', isActive: true, deletedAt: null }, select: { id: true, fullName: true, username: true } }),
  ]);
  return [...new Map([...grants.map(grant => grant.user), ...admins].map(user => [user.id, user])).values()];
}));

treasuryRoutes.post('/boxes', endpoint((req, tx, c) => TreasuryService.createBox(tx, { ...createBoxSchema.parse(req.body), branchId: c.branchId, userId: c.userId }), true, 201));
treasuryRoutes.patch('/boxes/:boxId', endpoint((req, tx, c) => TreasuryService.updateBox(tx, { ...updateBoxSchema.parse(req.body), branchId: c.branchId, userId: c.userId, boxId: id(req, 'boxId') }), true));
treasuryRoutes.post('/boxes/:boxId/keepers', endpoint((req, tx, c) => TreasuryService.setKeeper(tx, { branchId: c.branchId, userId: c.userId, boxId: id(req, 'boxId'), keeperUserId: z.object({ userId: uuid }).strict().parse(req.body).userId }), true));
treasuryRoutes.delete('/boxes/:boxId/keepers/:userId', endpoint((req, tx, c) => TreasuryService.setKeeper(tx, { branchId: c.branchId, userId: c.userId, boxId: id(req, 'boxId'), keeperUserId: id(req, 'userId'), remove: true }), true));
treasuryRoutes.post('/boxes/:boxId/open', endpoint((req, tx, c) => TreasuryService.openBox(tx, { ...countSchema.parse(req.body), branchId: c.branchId, userId: c.userId, boxId: id(req, 'boxId') }), true));
treasuryRoutes.post('/boxes/:boxId/adjustments', endpoint((req, tx, c) => TreasuryService.adjustBox(tx, { ...boxAdjustmentSchema.parse(req.body), branchId: c.branchId, userId: c.userId, boxId: id(req, 'boxId') }), true, 201));
treasuryRoutes.post('/boxes/:boxId/close-days', endpoint((req, tx, c) => closeDaysMatched(tx, { ...z.object({ through: date }).strict().parse(req.body),
  branchId: c.branchId, userId: c.userId, boxId: id(req, 'boxId') }), true, 201));
treasuryRoutes.post('/boxes/:boxId/close', endpoint((req, tx, c) => TreasuryService.closeDay(tx, { ...countSchema.parse(req.body), branchId: c.branchId, userId: c.userId, boxId: id(req, 'boxId') }), true, 201));
treasuryRoutes.post('/handovers', endpoint(async (req, tx, c) => {
  const input = transferSchema.parse(req.body);
  const { box } = await visibleBox(tx, c.userId, c.scope, input.fromBoxId);
  if (box.kind !== 'CUSTODY') throw new ValidationError('A handover must start from your custody');
  return TreasuryService.transfer(tx, { ...input, branchId: c.branchId, userId: c.userId });
}, true, 201));
treasuryRoutes.post('/transfers', endpoint(async (req, tx, c) => {
  const input = transferSchema.parse(req.body);
  await treasuryActor(tx, c.userId, c.branchId); await treasuryAdmin(tx, c.userId, 'TRANSFER_BRANCH_MONEY', input.fromBoxId);
  const { box } = await visibleBox(tx, c.userId, c.scope, input.fromBoxId);
  if (box.kind === 'CUSTODY') throw new ValidationError('Use a pending handover for custody cash');
  return TreasuryService.transfer(tx, { ...input, branchId: c.branchId, userId: c.userId });
}, true, 201));
treasuryRoutes.post('/handovers/:voucherId/confirm', endpoint((req, tx, c) => TreasuryService.decideTransfer(tx, { branchId: c.branchId, userId: c.userId, voucherId: id(req, 'voucherId'), decision: 'CONFIRM' }), true));
treasuryRoutes.post('/handovers/:voucherId/reject', endpoint((req, tx, c) => TreasuryService.decideTransfer(tx, { branchId: c.branchId, userId: c.userId, voucherId: id(req, 'voucherId'), decision: 'REJECT', reason: handoverRejectSchema.parse(req.body).reason }), true));
treasuryRoutes.post('/shortages/:shortageId/settle', endpoint((req, tx, c) => TreasuryService.settleShortage(tx, { ...settlementSchema.parse(req.body), branchId: c.branchId, userId: c.userId, shortageId: id(req, 'shortageId') }), true));
treasuryRoutes.post('/shortages/:shortageId/write-off', endpoint((req, tx, c) => TreasuryService.writeOffShortage(tx, { ...shortageWriteOffSchema.parse(req.body), branchId: c.branchId, userId: c.userId, shortageId: id(req, 'shortageId') }), true));

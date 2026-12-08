import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { AuthenticationError, AuthorizationError, ValidationError } from '../../lib/errors';
import { databaseUuidSchema } from '../../validators/database-uuid';
import { userTextSchema } from '../../validators/user-text';
import type { BranchScope } from '../branches/branch-scope';
import { parseBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { treasuryActor, treasuryAdmin, treasuryWriteBranch, type TreasuryTx } from './treasury-policy';
import { badges, boxStatement, dailyCloses, destinations, handovers, listBoxes, shortages, treasuryReadContext, visibleBox, voucherDetail } from './treasury-reads';
import { TreasuryService } from './treasury.service';
import { treasuryBalances, treasuryHistory, treasuryMovements, treasuryReconciliation } from './treasury-reports';

const uuid = databaseUuidSchema();
const money = z.string().trim().regex(/^-?(?:0|[1-9]\d*)(?:\.\d{1,2})?$/, 'Enter an exact decimal amount');
const date = z.string().refine(value => { try { parseBusinessDate(value); return true; } catch { return false; } }, 'Use a valid YYYY-MM-DD business date');
const businessDate = date.default(() => todayInBusinessTimezone());
const reason = userTextSchema({ field: 'Reason', min: 1, max: 1000 });
const boxFields = { name: userTextSchema({ field: 'Box name', min: 1, max: 160 }), kind: z.enum(['BRANCH_CASH', 'BANK']), currency: z.enum(['USD', 'LBP']), allowNegative: z.boolean().optional() };
const createBoxSchema = z.object(boxFields).strict().refine(value => !value.allowNegative || value.kind === 'BANK', { message: 'Only bank boxes may allow overdraft', path: ['allowNegative'] });
const updateBoxSchema = z.object({ name: boxFields.name.optional(), isActive: z.boolean().optional(), allowNegative: z.boolean().optional() }).strict().refine(value => Object.keys(value).length > 0, 'Choose a field to update');
const transferSchema = z.object({ fromBoxId: uuid, toBoxId: uuid, amount: money, businessDate, requestId: uuid, reason: reason.optional() }).strict();
const countSchema = z.object({ countedBalance: money, businessDate, reason: reason.optional(), expectedVersion: z.number().int().nonnegative().optional() }).strict();
const adjustmentSchema = z.object({ amount: money, businessDate, requestId: uuid, reason }).strict();
const settlementSchema = z.object({ businessDate, method: z.enum(['CASH', 'CARD', 'BANK_TRANSFER', 'CHECK', 'OTHER']), boxId: uuid.optional() }).strict();
const statementSchema = z.object({ from: date.optional(), to: date.optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(50) }).strict();
type Context = { userId: string; scope: BranchScope; branchId: string };
function endpoint(operation: (req: Request, tx: TreasuryTx, context: Context) => Promise<unknown>, write = false, status = 200): RequestHandler {
  return async (req, res, next) => {
    try {
      if (!req.user || !req.branchScope) throw new AuthenticationError();
      const scope = req.branchScope;
      const branchId = write ? treasuryWriteBranch(scope) : '';
      const data = await runFinancialTransaction(tx => operation(req, tx, { userId: req.user!.userId, scope, branchId }));
      res.status(status).json({ success: true, data, meta: { canWrite: scope.mode === 'single' && scope.branchIds.length === 1, businessDate: todayInBusinessTimezone() } });
    } catch (error) {
      next(error instanceof z.ZodError ? new ValidationError(`Validation failed: ${error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`) : error);
    }
  };
}
const id = (req: Request, name: string) => uuid.parse(req.params[name]);
export const treasuryRoutes = Router();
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
treasuryRoutes.post('/boxes/:boxId/adjustments', endpoint((req, tx, c) => TreasuryService.adjustBox(tx, { ...adjustmentSchema.parse(req.body), branchId: c.branchId, userId: c.userId, boxId: id(req, 'boxId') }), true, 201));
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
treasuryRoutes.post('/handovers/:voucherId/reject', endpoint((req, tx, c) => TreasuryService.decideTransfer(tx, { branchId: c.branchId, userId: c.userId, voucherId: id(req, 'voucherId'), decision: 'REJECT', reason: z.object({ reason }).strict().parse(req.body).reason }), true));
treasuryRoutes.post('/shortages/:shortageId/settle', endpoint((req, tx, c) => TreasuryService.settleShortage(tx, { ...settlementSchema.parse(req.body), branchId: c.branchId, userId: c.userId, shortageId: id(req, 'shortageId') }), true));

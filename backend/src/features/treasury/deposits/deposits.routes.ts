import { Router, type Request } from 'express';
import { z } from 'zod';
import { NotFoundError } from '../../../lib/errors';
import { databaseUuidSchema } from '../../../validators/database-uuid';
import { CollectionsService } from '../../financial/collections/collections.service';
import { endpoint, type TreasuryContext } from '../treasury-endpoint';
import { treasuryActor, treasuryAdmin, type TreasuryTx } from '../treasury-policy';
import { releaseDeposits, putDepositOnOrder } from './deposit-links';
import { depositInvoices, listDeposits } from './deposit-list';
import { cancelDeposit, cancelOldPrepaid } from './deposit-refund';

const uuid = databaseUuidSchema();
const id = (req: Request) => uuid.parse(req.params.id);
/** An amount as the lists give it, for example "200.00". */
const shown = z.string().regex(/^\d{1,15}(\.\d{1,4})?$/);
const refresh = CollectionsService.refreshAfterPayment.bind(CollectionsService);
const listSchema = z.object({ status: z.enum(['HELD', 'USED', 'REFUNDED', 'ALL']).default('HELD'), search: z.string().trim().max(200).optional(), customerId: uuid.optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }).strict();

async function inBranch(tx: TreasuryTx, advanceId: string, context: TreasuryContext) {
  await treasuryActor(tx, context.userId, context.branchId);
  if (!await tx.customerAdvance.findFirst({ where: { id: advanceId, branchId: context.branchId }, select: { id: true } })) throw new NotFoundError('Deposit in this branch not found');
  return advanceId;
}

/** Mounted at /api/v1/treasury/deposits. */
export const depositsRoutes = Router();
depositsRoutes.get('/', endpoint((req, tx, c) => listDeposits(tx, c.userId, c.scope, listSchema.parse(req.query))));
depositsRoutes.get('/invoices', endpoint((req, tx, c) => depositInvoices(tx, c.userId, c.scope, z.object({ customerId: uuid }).strict().parse(req.query).customerId)));
depositsRoutes.post('/:id/use', endpoint(async (req, tx, c) => {
  const body = z.object({ salesOrderId: uuid, requestId: uuid }).strict().parse(req.body), advanceId = await inBranch(tx, id(req), c);
  await putDepositOnOrder(tx, { ...body, advanceId, userId: c.userId });
  return { advanceId, salesOrderId: body.salesOrderId };
}, true, 200, refresh));
depositsRoutes.post('/:id/release', endpoint(async (req, tx, c) => {
  const { salesOrderId } = z.object({ salesOrderId: uuid.optional() }).strict().parse(req.body ?? {});
  await treasuryAdmin(tx, c.userId, 'RELEASE_DEPOSIT', id(req));
  return { released: await releaseDeposits(tx, { advanceId: await inBranch(tx, id(req), c), userId: c.userId, reason: 'Removed from the invoice by admin', ...(salesOrderId ? { shownOn: salesOrderId } : {}) }) };
}, true, 200, refresh));
depositsRoutes.post('/:id/cancel', endpoint((req, tx, c) => cancelDeposit(tx, {
  ...z.object({ boxId: uuid, requestId: uuid, refund: shown.optional() }).strict().parse(req.body), advanceId: id(req), branchId: c.branchId, userId: c.userId }), true, 200, refresh));
depositsRoutes.post('/old/:id/cancel', endpoint((req, tx, c) => cancelOldPrepaid(tx, {
  ...z.object({ boxIds: z.object({ USD: uuid.optional(), LBP: uuid.optional() }).strict(), requestId: uuid, refund: z.object({ USD: shown.optional(), LBP: shown.optional() }).strict().optional() }).strict().parse(req.body),
  prepaidId: id(req), branchId: c.branchId, userId: c.userId }), true, 200, refresh));

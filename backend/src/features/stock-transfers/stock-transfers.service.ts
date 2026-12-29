import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../lib/prisma';
import { requireCurrentAdmin } from '../../lib/admin-verification';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors';
import type { BranchScope } from '../branches/branch-scope';
import { businessDateStartInstant, businessDateToPrisma, prismaDateToBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import { createIdempotencyFingerprint, assertIdempotentReplay } from '../financial/infrastructure/idempotency';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { NotificationsService } from '../notifications/notifications.service';
import { BranchStockService } from '../inventory/branch-stock.service';
import { StockReadService } from '../inventory/stock-read.service';
import { normalizeRequiredReason } from '../inventory/inventory.validator';
import { AUTO_NOTE, noteOr } from '../../lib/automatic-notes';

type Actor = { userId: string; role: string };
type Tx = Prisma.TransactionClient;
export interface CreateTransferInput { fromBranchId: string; toBranchId: string; items: Array<{ productId: string; quantity: number }>; notes?: string | null; idempotencyKey: string }
export const TRANSFER_STATUSES = ['DRAFT', 'SENT', 'RECEIVED', 'CANCELLED'] as const;
export interface TransferListFilters { status?: (typeof TRANSFER_STATUSES)[number]; dateFrom?: string; dateTo?: string }
/** The warehouse each line leaves; a line left out comes off the shop floor. */
export interface SendTransferInput { places?: Array<{ lineId?: string; productId?: string; warehouseId: string }> }
export interface ReceiveTransferInput { items: Array<{ lineId: string; receivedQuantity: number; shortQuantity: number; warehouseId?: string | null }>; shortReason?: string | null }
const actor = { select: { id: true, fullName: true } };
const include = {
  fromBranch: { select: { id: true, name: true } }, toBranch: { select: { id: true, name: true } },
  createdBy: actor, sentBy: actor, receivedBy: actor, cancelledBy: actor,
  items: { include: { product: { select: { id: true, name: true, model: true, sku: true } }, outMovement: { select: { warehouse: { select: { name: true } } } }, inMovement: { select: { warehouse: { select: { name: true } } } } }, orderBy: { productId: 'asc' as const } },
} satisfies Prisma.StockTransferInclude;
const conflict = (message: string) => new AppError(message, 409, 'TRANSFER_CONFLICT');
/** Created on these shop business days, both ends included. */
function createdBetween(from?: string, to?: string): Prisma.DateTimeFilter {
  const after = to ? businessDateToPrisma(to) : null;
  after?.setUTCDate(after.getUTCDate() + 1);
  return { ...(from ? { gte: businessDateStartInstant(from) } : {}), ...(after ? { lt: businessDateStartInstant(prismaDateToBusinessDate(after)) } : {}) };
}
const whole = (quantity: number) => Number.isSafeInteger(quantity) && quantity >= 0 && quantity <= 100_000;

async function load(tx: Tx, id: string) {
  const document = await tx.stockTransfer.findUnique({ where: { id }, include });
  if (!document) throw new NotFoundError('Transfer not found / التحويل غير موجود');
  return document;
}
async function active(tx: Tx, branchId: string) {
  if (!await tx.branch.findFirst({ where: { id: branchId, isActive: true } })) throw new ValidationError('Choose an active branch / اختر فرعًا نشطًا');
}

export class StockTransfersService {
  static async create(input: CreateTransferInput, user: Actor, scope: BranchScope) {
    const selected = BranchStockService.writeBranch(scope);
    if (selected !== input.fromBranchId) throw conflict('Select the source branch before creating a transfer / اختر الفرع المرسل أولًا');
    if (input.fromBranchId === input.toBranchId) throw new ValidationError('Choose two different branches / اختر فرعين مختلفين');
    if (!input.idempotencyKey || !input.items.length || input.items.length > 100) throw new ValidationError('Choose from 1 to 100 products and a request key');
    if (new Set(input.items.map((item) => item.productId)).size !== input.items.length || input.items.some((item) => !whole(item.quantity) || item.quantity === 0)) throw new ValidationError('Use each product once with a positive whole quantity');
    const items = [...input.items].sort((a,b) => a.productId.localeCompare(b.productId));
    const fingerprint = createIdempotencyFingerprint({ from: input.fromBranchId, to: input.toBranchId, items, notes: input.notes?.trim() || null, userId: user.userId });
    return runFinancialTransaction(async (tx) => {
      await BranchStockService.assertAccess(tx, user.userId, input.fromBranchId);
      await active(tx, input.toBranchId);
      const previous = await tx.stockTransfer.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include });
      if (previous) { assertIdempotentReplay({ existingFingerprint: previous.requestFingerprint, incomingFingerprint: fingerprint }); return previous; }
      for (const line of items) {
        const product = await tx.product.findUnique({ where: { id: line.productId } });
        if (!product?.trackStock) throw new ValidationError('Transfers require a stock-tracked product / التحويل يتطلب منتجًا له تتبع مخزون');
        if (await BranchStockService.quantity(tx, line.productId, input.fromBranchId) < line.quantity) throw conflict('Insufficient stock in the source branch / المخزون في الفرع المرسل غير كافٍ');
      }
      const id = randomUUID();
      return tx.stockTransfer.create({ data: {
        id, number: `ST-${todayInBusinessTimezone().replaceAll('-', '')}-${id.slice(0,8).toUpperCase()}`,
        idempotencyKey: input.idempotencyKey, requestFingerprint: fingerprint,
        fromBranchId: input.fromBranchId, toBranchId: input.toBranchId, notes: input.notes?.trim() || null,
        createdById: user.userId, items: { create: items.map((item) => ({ ...item, id: randomUUID() })) },
      }, include });
    });
  }

  static async send(id: string, user: Actor, scope: BranchScope, input: SendTransferInput = {}) {
    BranchStockService.writeBranch(scope);
    return runFinancialTransaction(async (tx) => {
      const document = await load(tx, id);
      await BranchStockService.assertAccess(tx, user.userId, document.fromBranchId);
      await active(tx, document.toBranchId);
      if (document.status === 'SENT' || document.status === 'RECEIVED') return document;
      if (document.status !== 'DRAFT') throw conflict('Only a draft transfer can be sent');
      const changed = await tx.stockTransfer.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'SENT', sentAt: new Date(), sentById: user.userId } });
      if (changed.count !== 1) throw conflict('This transfer changed. Refresh and try again.');
      // A transfer holds each product once, so a product names its line.
      const names = (place: { lineId?: string; productId?: string }, line: { id: string; productId: string }) =>
        place.lineId ? place.lineId === line.id : place.productId === line.productId;
      if (input.places?.some((place) => !document.items.some((line) => names(place, line)))) throw new ValidationError('A place names a line that is not on this transfer');
      for (const line of document.items) {
        const warehouseId = input.places?.find((place) => names(place, line))?.warehouseId;
        const result = await BranchStockService.change(tx, { productId: line.productId, branchId: document.fromBranchId, warehouseId, quantityChange: -line.quantity, valuation:{kind:'LOCATION'}, movementType: 'TRANSFER_OUT', userId: user.userId, reason: `Sent transfer ${document.number}`, referenceType: 'STOCK_TRANSFER_LINE', referenceId: line.id });
        await tx.stockTransferLine.update({ where: { id: line.id }, data: { outMovementId: result.movement!.id } });
      }
      return load(tx, id);
    });
  }

  static async receive(id: string, input: ReceiveTransferInput, user: Actor, scope: BranchScope) {
    BranchStockService.writeBranch(scope);
    if (new Set(input.items.map((item) => item.lineId)).size !== input.items.length || input.items.some((item) => !whole(item.receivedQuantity) || !whole(item.shortQuantity))) throw new ValidationError('Enter whole received and short quantities once for each line');
    const fingerprint = createIdempotencyFingerprint({ items: input.items.map(({ warehouseId, ...item }) => warehouseId ? { ...item, warehouseId } : item).sort((a,b) => a.lineId.localeCompare(b.lineId)), shortReason: input.shortReason?.trim() || null });
    return runFinancialTransaction(async (tx) => {
      const document = await load(tx, id);
      await BranchStockService.assertAccess(tx, user.userId, document.toBranchId);
      const short = input.items.some((item) => item.shortQuantity > 0);
      if (short) {
        await requireCurrentAdmin(user.userId, { action: 'RECEIVE_SHORT_TRANSFER', recordType: 'STOCK_TRANSFER', recordId: id }, tx);
      }
      if (document.status === 'RECEIVED') {
        assertIdempotentReplay({ existingFingerprint: document.receiveFingerprint!, incomingFingerprint: fingerprint });
        return document;
      }
      if (document.status !== 'SENT') throw conflict('Only a sent transfer can be received');
      const shortReason = short ? noteOr(input.shortReason, AUTO_NOTE.receivedShort) : input.shortReason?.trim() || null;
      if (input.items.length !== document.items.length) throw new ValidationError('Account for every transfer line as received or short');
      for (const line of document.items) {
        const amount = input.items.find((item) => item.lineId === line.id);
        if (!amount || amount.receivedQuantity + amount.shortQuantity !== line.quantity) throw new ValidationError('Received plus short must equal the sent quantity for every line');
      }
      const changed = await tx.stockTransfer.updateMany({ where: { id, status: 'SENT' }, data: { status: 'RECEIVED', receivedAt: new Date(), receivedById: user.userId, shortReason, receiveFingerprint: fingerprint } });
      if (changed.count !== 1) throw conflict('This transfer changed. Refresh and try again.');
      for (const line of document.items) {
        const amount = input.items.find((item) => item.lineId === line.id)!;
        const result = amount.receivedQuantity > 0 ? await BranchStockService.change(tx, { productId: line.productId, branchId: document.toBranchId, warehouseId: amount.warehouseId, quantityChange: amount.receivedQuantity, valuation:{kind:'LOCATION'}, movementType: 'TRANSFER_IN', userId: user.userId, reason: `Received transfer ${document.number}`, referenceType: 'STOCK_TRANSFER_LINE', referenceId: line.id }) : null;
        if(amount.shortQuantity>0)await BranchStockService.change(tx,{productId:line.productId,branchId:document.fromBranchId,originalMovementId:line.outMovementId??undefined,quantityChange:0,valuation:{kind:'TRANSFER_LOSS',quantity:amount.shortQuantity},movementType:'TRANSFER_OUT',userId:user.userId,reason:shortReason!,referenceType:'STOCK_TRANSFER_LINE',referenceId:line.id});
        await tx.stockTransferLine.update({ where: { id: line.id }, data: { receivedQuantity: amount.receivedQuantity, shortQuantity: amount.shortQuantity, inMovementId: result?.movement?.id ?? null } });
      }
      await notifyTransfer(tx, document, 'TRANSFER_RECEIVED', user.userId, short ? `Short: ${shortReason}` : null);
      return load(tx, id);
    });
  }

  static async cancel(id: string, input: { reason: string }, user: Actor, scope: BranchScope) {
    BranchStockService.writeBranch(scope);
    const reason = normalizeRequiredReason(input.reason);
    return runFinancialTransaction(async (tx) => {
      const document = await load(tx, id);
      await BranchStockService.assertAccess(tx, user.userId, document.fromBranchId, Boolean(document.sentAt));
      if (document.sentAt) await requireCurrentAdmin(user.userId, { action: 'CANCEL_SENT_TRANSFER', recordType: 'STOCK_TRANSFER', recordId: id }, tx);
      if (document.status === 'CANCELLED') return document;
      if (document.status === 'RECEIVED') throw conflict('Received transfers cannot be changed. Create a new transfer back. / التحويل المستلم لا يتغير. أنشئ تحويلًا جديدًا للإرجاع.');
      const changed = await tx.stockTransfer.updateMany({ where: { id, status: document.status }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: user.userId, cancelReason: reason } });
      if (changed.count !== 1) throw conflict('This transfer changed. Refresh and try again.');
      if (document.status === 'SENT') for (const line of document.items) {
        if (!line.outMovementId) throw conflict('The transfer is missing its original stock movement');
        const result = await BranchStockService.change(tx, { productId: line.productId, originalMovementId: line.outMovementId, quantityChange: line.quantity, valuation:{kind:'LOCATION'}, movementType: 'TRANSFER_CANCEL', userId: user.userId, reason, referenceType: 'STOCK_TRANSFER_LINE', referenceId: line.id });
        await tx.stockTransferLine.update({ where: { id: line.id }, data: { cancelMovementId: result.movement!.id } });
      }
      await notifyTransfer(tx, document, 'TRANSFER_CANCELLED', user.userId, reason);
      return load(tx, id);
    });
  }

  static async list(user: Actor, scope: BranchScope, page = 1, pageSize = 25, filters: TransferListFilters = {}) {
    const policy = await StockReadService.policy(user, scope);
    // The branch rule is its own OR; filters sit beside it, so they can only narrow it.
    const where: Prisma.StockTransferWhereInput = {
      OR: [{ fromBranchId: { in: policy.branchIds } }, { toBranchId: { in: policy.branchIds } }],
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.dateFrom || filters.dateTo ? { createdAt: createdBetween(filters.dateFrom, filters.dateTo) } : {}),
    };
    const [items, total] = await Promise.all([prisma.stockTransfer.findMany({ where, include, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }), prisma.stockTransfer.count({ where })]);
    return { items, total, page, pageSize };
  }

  static async get(id: string, user: Actor, scope: BranchScope) {
    const policy = await StockReadService.policy(user, scope);
    const document = await prisma.stockTransfer.findUnique({ where: { id }, include });
    if (!document || !policy.branchIds.some((branchId) => [document.fromBranchId, document.toBranchId].includes(branchId))) throw new NotFoundError('Transfer not found');
    return document;
  }
}

/** Whoever made or sent the transfer hears that it arrived or was cancelled. */
async function notifyTransfer(tx: Prisma.TransactionClient, document: { id: string; number: string; createdById: string; sentById?: string | null; fromBranchId: string; toBranchId: string },
  kind: 'TRANSFER_RECEIVED' | 'TRANSFER_CANCELLED', actorId: string, body: string | null) {
  const branches = await tx.branch.findMany({ where: { id: { in: [document.fromBranchId, document.toBranchId] } }, select: { id: true, name: true } });
  const to = branches.find((branch) => branch.id === document.toBranchId)?.name ?? 'the other branch';
  await NotificationsService.notify(tx, [document.createdById, document.sentById], {
    kind, title: kind === 'TRANSFER_RECEIVED' ? `Transfer ${document.number} received at ${to}` : `Transfer ${document.number} cancelled`,
    body, branchId: document.fromBranchId, entityType: 'stock_transfer', entityId: document.id, route: `/inventory/transfers/${document.id}`,
    dedupeKey: `transfer:${document.id}:${kind === 'TRANSFER_RECEIVED' ? 'received' : 'cancelled'}`,
  }, { except: actorId });
}

import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../lib/prisma';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors';
import { assertInScope, writeBranch, type BranchScope } from '../branches/branch-scope';
import { assertIdempotentReplay, createIdempotencyFingerprint } from '../financial/infrastructure/idempotency';
import { NotificationsService } from '../notifications/notifications.service';
import { ProductsService } from '../service/products/products.service';
import type { ProductLabelsQueryInput } from '../service/products/products.validator';

type Actor = { userId: string; role: string };
export interface CreatePrintJobInput {
  kind: 'PRICING_CARD' | 'LABEL'; productIds: string[]; copies: number; templateId?: string | null; note?: string | null; idempotencyKey: string;
}
const person = { select: { id: true, fullName: true } };
const include = {
  branch: { select: { id: true, name: true } }, template: { select: { id: true, name: true } },
  requestedBy: person, printedBy: person, dismissedBy: person,
  items: { orderBy: { productId: 'asc' as const }, include: { product: { select: { id: true, name: true, model: true, sku: true, barcode: true } } } },
} satisfies Prisma.PrintJobInclude;
type JobRow = Prisma.PrintJobGetPayload<{ include: typeof include }>;

const conflict = (message: string, code: string) => new AppError(message, 409, code);
export function serializePrintJob(job: JobRow) {
  return {
    id: job.id, kind: job.kind, status: job.status, branch: job.branch, copies: job.copies, note: job.note,
    template: job.template, requestedBy: job.requestedBy, createdAt: job.createdAt,
    printedAt: job.printedAt, printedBy: job.printedBy, dismissedAt: job.dismissedAt, dismissedBy: job.dismissedBy, dismissReason: job.dismissReason,
    items: job.items.map(({ product }) => ({ productId: product.id, name: product.name, model: product.model, sku: product.sku, barcode: product.barcode })),
  };
}

/**
 * The phone print queue. The PC renders and prints (the desktop's own card and label pages); a job only
 * remembers what was asked for, who asked and what happened. Anyone signed in may request or print, as
 * anyone may open the Products print pages; a user works on the branch they have selected.
 */
export class PrintJobsService {
  static async create(input: CreatePrintJobInput, user: Actor, scope: BranchScope) {
    const branchId = writeBranch(scope);
    const productIds = [...new Set(input.productIds)].sort();
    if (!productIds.length || productIds.length > 100) throw new ValidationError('Choose from 1 to 100 products');
    if (!Number.isInteger(input.copies) || input.copies < 1 || input.copies > 20) throw new ValidationError('Choose from 1 to 20 copies');
    if (input.kind !== 'PRICING_CARD' && input.templateId) throw new ValidationError('Only a pricing card has a template');
    const fingerprint = createIdempotencyFingerprint({ kind: input.kind, productIds, copies: input.copies, templateId: input.templateId ?? null,
      note: input.note?.trim() || null, userId: user.userId, branchId });
    const existing = await prisma.printJob.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include });
    if (existing) { assertIdempotentReplay({ existingFingerprint: existing.requestFingerprint, incomingFingerprint: fingerprint }); return { job: serializePrintJob(existing), replayed: true }; }
    const products = await prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, isActive: true, name: true } });
    if (products.length !== productIds.length) throw new NotFoundError('A product on the request was not found');
    const archived = products.filter((product) => !product.isActive);
    if (archived.length) throw new ValidationError(`${archived[0]!.name} is archived and cannot be printed`);
    if (input.templateId) {
      const template = await prisma.pricingCardTemplate.findUnique({ where: { id: input.templateId }, select: { isActive: true } });
      if (!template?.isActive) throw new ValidationError('Choose an active pricing card template');
    }
    try {
      const created = await prisma.$transaction((tx) => tx.printJob.create({ data: {
        id: randomUUID(), idempotencyKey: input.idempotencyKey, requestFingerprint: fingerprint, kind: input.kind, branchId,
        templateId: input.templateId ?? null, copies: input.copies, note: input.note?.trim() || null, requestedById: user.userId,
        items: { create: productIds.map((productId) => ({ id: randomUUID(), productId })) },
      }, include }));
      return { job: serializePrintJob(created), replayed: false };
    } catch (error) {
      // Two sends of the same action at once: the second finds the first.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await prisma.printJob.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include });
        if (raced) { assertIdempotentReplay({ existingFingerprint: raced.requestFingerprint, incomingFingerprint: fingerprint }); return { job: serializePrintJob(raced), replayed: true }; }
      }
      throw error;
    }
  }

  static async list(scope: BranchScope, query: { status: 'WAITING' | 'PRINTED' | 'DISMISSED' | 'ALL'; page: number; pageSize: number }) {
    const where: Prisma.PrintJobWhereInput = { branchId: { in: scope.branchIds }, ...(query.status === 'ALL' ? {} : { status: query.status }) };
    const [total, rows] = await Promise.all([
      prisma.printJob.count({ where }),
      prisma.printJob.findMany({ where, include, orderBy: [{ createdAt: query.status === 'WAITING' ? 'asc' : 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    ]);
    return { items: rows.map(serializePrintJob), total, page: query.page, pageSize: query.pageSize };
  }

  /** The badge: requests waiting on the branches the user can see. */
  static async summary(scope: BranchScope) {
    return { waiting: await prisma.printJob.count({ where: { branchId: { in: scope.branchIds }, status: 'WAITING' } }) };
  }

  static async get(id: string, scope: BranchScope) { return serializePrintJob(await this.load(id, scope)); }

  private static async load(id: string, scope: BranchScope) {
    const job = await prisma.printJob.findUnique({ where: { id }, include });
    if (!job) throw new NotFoundError('Print request not found');
    assertInScope(job.branchId, scope, 'Print request not found');
    return job;
  }

  /**
   * The desktop printed the request (through its normal card or label page): mark it printed. For a pricing card
   * the price each card showed is stored, which is what "changed since last print" later compares with.
   * Marking a printed request again is a no-op; a dismissed one stays dismissed.
   */
  static async markPrinted(id: string, user: Actor, scope: BranchScope) {
    const job = await this.load(id, scope);
    if (job.status === 'PRINTED') return serializePrintJob(job);
    if (job.status === 'DISMISSED') throw conflict('This request was dismissed', 'PRINT_JOB_DISMISSED');
    const prices = job.kind === 'PRICING_CARD' ? await this.currentCardPrices(job.items.map((item) => item.productId)) : new Map();
    await prisma.$transaction(async (tx) => {
      const moved = await tx.printJob.updateMany({ where: { id, status: 'WAITING' }, data: { status: 'PRINTED', printedAt: new Date(), printedById: user.userId } });
      if (!moved.count) return;
      await notifyPrintJob(tx, job, 'PRINT_DONE', user.userId, null);
      for (const [productId, card] of prices) await tx.printJobItem.updateMany({ where: { jobId: id, productId },
        data: { printedPrice: card.price, printedCurrency: card.currency } });
    });
    return serializePrintJob(await this.load(id, scope));
  }

  static async dismiss(id: string, input: { reason?: string | null }, user: Actor, scope: BranchScope) {
    const job = await this.load(id, scope);
    if (job.status === 'DISMISSED') return serializePrintJob(job);
    if (job.status === 'PRINTED') throw conflict('This request was already printed', 'PRINT_JOB_PRINTED');
    await prisma.$transaction(async (tx) => {
      const moved = await tx.printJob.updateMany({ where: { id, status: 'WAITING' }, data: { status: 'DISMISSED', dismissedAt: new Date(), dismissedById: user.userId,
        dismissReason: input.reason?.trim() || null } });
      if (moved.count) await notifyPrintJob(tx, job, 'PRINT_DISMISSED', user.userId, input.reason?.trim() || null);
    });
    return serializePrintJob(await this.load(id, scope));
  }

  /** The cash price each card shows now (the pricing-card route's own number) with the product's currency. */
  static async currentCardPrices(productIds: string[]) {
    const [labels, products] = await Promise.all([
      ProductsService.labels({ ids: productIds, includePrice: true, includePriceCode: false, includeArchived: true } as ProductLabelsQueryInput),
      prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, priceCurrency: true } }),
    ]);
    const currency = new Map(products.map((product) => [product.id, product.priceCurrency]));
    const prices = new Map<string, { price: string; currency: string }>();
    for (const label of labels.labels) if (label.cashPrice != null) prices.set(label.id, { price: String(label.cashPrice), currency: currency.get(label.id) ?? 'USD' });
    return prices;
  }
}

/** The phone user who asked for cards or labels hears that they were printed, or why not. */
async function notifyPrintJob(tx: Prisma.TransactionClient, job: { id: string; kind: string; branchId: string; requestedById: string; items: unknown[] },
  kind: 'PRINT_DONE' | 'PRINT_DISMISSED', actorId: string, reason: string | null) {
  const what = `${job.items.length} ${job.kind === 'PRICING_CARD' ? 'price card' : 'label'}${job.items.length === 1 ? '' : 's'}`;
  await NotificationsService.notify(tx, [job.requestedById], {
    kind, title: kind === 'PRINT_DONE' ? `Printed: ${what}` : `Not printed: ${what}`, body: reason,
    branchId: job.branchId, entityType: 'print_job', entityId: job.id, route: '/print-requests',
    dedupeKey: `print-job:${job.id}:${kind === 'PRINT_DONE' ? 'printed' : 'dismissed'}`,
  }, { except: actorId });
}

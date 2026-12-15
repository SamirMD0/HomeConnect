import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import type { BranchScope } from '../branches/branch-scope';

/** A phone keeps a print request for this many days after it was printed or dismissed; a waiting one always. */
export const PRINT_JOB_DAYS = 30;
export const printJobCutoff = (now = new Date()) => new Date(now.getTime() - PRINT_JOB_DAYS * 86400000);

/** Requests a snapshot copies: every waiting one, and those closed in the last 30 days. */
export const printJobSnapshotWhere = (now = new Date()): Prisma.PrintJobWhereInput => ({ OR: [
  { status: 'WAITING' },
  { printedAt: { gte: printJobCutoff(now) } },
  { dismissedAt: { gte: printJobCutoff(now) } },
] });

/** Requests closed in [from, to): the daily sweep's page. */
export const printJobsClosedBetween = (from: Date, to: Date): Prisma.PrintJobWhereInput => ({ OR: [
  { status: 'PRINTED', printedAt: { gte: from, lt: to } },
  { status: 'DISMISSED', dismissedAt: { gte: from, lt: to } },
] });

const person = { select: { fullName: true } };

/**
 * A print request as its requester sees it on the phone: what was asked for, its
 * status, and who printed or dismissed it. Names are the products' live names. No
 * cost or price field is selected: the queue holds only the request.
 */
export async function loadPrintJob(id: string, scope: BranchScope, now = new Date()) {
  const job = await prisma.printJob.findFirst({ where: { id, branchId: { in: scope.branchIds } }, select: {
    id: true, branchId: true, kind: true, status: true, copies: true, note: true, templateId: true,
    template: { select: { name: true } },
    requestedById: true, createdAt: true, printedAt: true, printedBy: person, dismissedAt: true, dismissedBy: person, dismissReason: true,
    items: { orderBy: { productId: 'asc' }, select: { productId: true,
      product: { select: { name: true, model: true, sku: true, barcode: true } } } },
  } });
  if (!job) return null;
  const closedAt = job.status === 'PRINTED' ? job.printedAt : job.status === 'DISMISSED' ? job.dismissedAt : null;
  if (closedAt && closedAt < printJobCutoff(now)) return null;
  return {
    id: job.id, branchId: job.branchId, requestedById: job.requestedById, kind: job.kind, status: job.status, copies: job.copies, note: job.note,
    templateId: job.templateId, templateName: job.template?.name ?? null,
    items: job.items.map(({ productId, product }) => ({ productId, name: product.name, model: product.model, sku: product.sku, barcode: product.barcode })),
    createdAt: job.createdAt.toISOString(),
    printedAt: job.printedAt?.toISOString() ?? null, printedByName: job.printedBy?.fullName ?? null,
    dismissedAt: job.dismissedAt?.toISOString() ?? null, dismissedByName: job.dismissedBy?.fullName ?? null, dismissReason: job.dismissReason,
  };
}
export type PrintJobSyncData = NonNullable<Awaited<ReturnType<typeof loadPrintJob>>>;

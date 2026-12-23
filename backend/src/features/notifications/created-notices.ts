import type { Prisma } from '@prisma/client';
import { NotificationsService } from './notifications.service';
import { customerRoute } from './payment-words';

type Tx = Prisma.TransactionClient;

/** "by Rami · Barja": who created it and where. Names only; nothing staff cannot see. */
async function byWhoWhere(tx: Tx, creatorId: string | null, branchId: string | null) {
  const [user, branch] = await Promise.all([
    creatorId ? tx.user.findUnique({ where: { id: creatorId }, select: { fullName: true } }) : null,
    branchId ? tx.branch.findUnique({ where: { id: branchId }, select: { name: true } }) : null,
  ]);
  return [user ? `by ${user.fullName}` : null, branch?.name?.trim() || null].filter(Boolean).join(' · ') || null;
}

/** The administrators hear about a new customer (not the creator, and never from a bulk import). Inside the create's transaction. */
export async function notifyCustomerCreated(tx: Tx, customer: { id: string; name: string; branchId: string | null }, creatorId: string) {
  await NotificationsService.notify(tx, await NotificationsService.adminIds(tx), {
    kind: 'CUSTOMER_CREATED', title: `New customer: ${customer.name.trim()}`, body: await byWhoWhere(tx, creatorId, customer.branchId),
    branchId: customer.branchId, entityType: 'customer', entityId: customer.id, route: customerRoute(customer.id), dedupeKey: `customer:${customer.id}:created`,
  }, { except: creatorId });
}

/** The administrators hear about a new repair job. Inside the create's transaction, so a repeat or lost race never notifies. */
export async function notifyRepairCreated(tx: Tx, job: { id: string; jobNumber: string; branchId: string | null; customerId: string }, creatorId: string) {
  const customer = await tx.customer.findUnique({ where: { id: job.customerId }, select: { name: true } });
  await NotificationsService.notify(tx, await NotificationsService.adminIds(tx), {
    kind: 'REPAIR_CREATED', title: `New repair ${job.jobNumber}${customer?.name ? ` · ${customer.name.trim()}` : ''}`, body: await byWhoWhere(tx, creatorId, job.branchId),
    branchId: job.branchId, entityType: 'service_job', entityId: job.id, route: `/service/${job.id}`, dedupeKey: `service-job:${job.id}:created`,
  }, { except: creatorId });
}

import { prisma } from '../../lib/prisma';
import { DashboardActivityService } from '../dashboard/activity/dashboard-activity.service';

/** Rows a phone keeps per branch in its "Recent activity" list. */
export const ACTIVITY_FEED_ITEMS = 30;

/**
 * Entities whose changes mean a branch's recent activity changed: a customer
 * record is re-sent for every payment, debt or plan, a supplier for every
 * payment or debt, and a repair job for every create or status change.
 */
export const ACTIVITY_SOURCE_ENTITIES = new Set(['customer', 'supplier', 'service_job']);

/**
 * One branch's recent activity as a phone shows it (M8): service jobs, customer
 * payments and debts, supplier payments and debts. Read with staff rules, so
 * admin-only rows (products, pricing presets, the legacy log) never appear, and
 * no row carries a cost field. One record per branch (its id is the branch id),
 * so every role's phone in that branch reads the same list. The record only
 * depends on its rows (updatedAt is the newest row's time, never "now"), so an
 * unchanged feed reads the same and the relay does not store it again.
 */
export async function loadActivityFeed(branchId: string) {
  const branch = await prisma.branch.findUnique({ where: { id: branchId }, select: { id: true, isActive: true } });
  if (!branch?.isActive) return null;
  const { items } = await DashboardActivityService.get(ACTIVITY_FEED_ITEMS + 10, 'EMPLOYEE', { mode: 'single', branchIds: [branchId] });
  const rows = items.filter((item) => item.kind !== 'other').slice(0, ACTIVITY_FEED_ITEMS).map((item) => ({
    id: item.id, kind: item.kind, action: item.action, entityId: item.entityId, title: item.title,
    amount: item.amount ?? null, currency: item.currency ?? null, actor: item.actor, occurredAt: item.occurredAt, route: item.route,
  }));
  const newest = rows.reduce<string | null>((max, row) => {
    const at = new Date(row.occurredAt).toISOString();
    return !max || at > max ? at : max;
  }, null);
  return { branchId, updatedAt: newest, items: rows };
}
export type ActivityFeedSyncData = NonNullable<Awaited<ReturnType<typeof loadActivityFeed>>>;

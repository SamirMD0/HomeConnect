import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { NotFoundError } from '../../lib/errors';

type Db = Prisma.TransactionClient | typeof prisma;

/** What a notification is about. The phone and the desktop pick an icon and a tone from it. */
export const NOTIFICATION_KINDS = [
  'ACTION_APPLIED', 'ACTION_REFUSED', 'ACTION_FAILED',
  'RETURN_APPROVED', 'RETURN_REJECTED',
  'TRANSFER_RECEIVED', 'TRANSFER_CANCELLED',
  'PAYMENT_RECORDED',
  'HANDOVER_WAITING', 'HANDOVER_CONFIRMED', 'HANDOVER_REJECTED',
  'PRINT_DONE', 'PRINT_DISMISSED',
  'STOCK_MISSING_REPORTED', 'STOCK_EXCEPTION_UPDATED',
  'NEW_PHONE',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface NotificationInput {
  kind: NotificationKind;
  title: string;
  body?: string | null;
  amount?: string | null;
  currency?: string | null;
  branchId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  route?: string | null;
  /** One per event: the same key for the same user is written once. */
  dedupeKey: string;
}

/** A phone or desktop keeps this many days of notifications. */
export const NOTIFICATION_DAYS = 14;
export const notificationCutoff = (now = new Date()) => new Date(now.getTime() - NOTIFICATION_DAYS * 86400000);

const clip = (value: string | null | undefined, max: number) => (value == null ? null : value.length > max ? `${value.slice(0, max - 1)}…` : value);

export const notificationSelect = {
  id: true, userId: true, kind: true, title: true, body: true, amount: true, currency: true, branchId: true,
  entityType: true, entityId: true, route: true, createdAt: true, readAt: true,
} as const satisfies Prisma.UserNotificationSelect;
type Row = Prisma.UserNotificationGetPayload<{ select: typeof notificationSelect }>;

export function serializeNotification(row: Row) {
  return { ...row, createdAt: row.createdAt.toISOString(), readAt: row.readAt?.toISOString() ?? null };
}
export type NotificationView = ReturnType<typeof serializeNotification>;

export class NotificationsService {
  /**
   * Notify users. Runs inside the caller's transaction, so a rolled-back action
   * never leaves a notification behind. The actor never notifies themselves.
   */
  static async notify(db: Db, userIds: Iterable<string | null | undefined>, input: NotificationInput, options: { except?: string | null } = {}) {
    const users = [...new Set([...userIds].filter((id): id is string => Boolean(id) && id !== options.except))];
    if (!users.length) return 0;
    const data = users.map((userId) => ({
      userId, kind: input.kind, title: clip(input.title, 200)!, body: clip(input.body, 500), amount: input.amount ?? null, currency: input.currency ?? null,
      branchId: input.branchId ?? null, entityType: input.entityType ?? null, entityId: input.entityId ?? null, route: input.route ?? null,
      dedupeKey: input.dedupeKey,
    }));
    return (await db.userNotification.createMany({ data, skipDuplicates: true })).count;
  }

  /** Active administrators: the owner's view of the shop. */
  static async adminIds(db: Db) {
    return (await db.user.findMany({ where: { role: 'ADMIN', isActive: true, deletedAt: null }, select: { id: true } })).map((user) => user.id);
  }

  /** Who decides a handover into this box: its current keepers, else the administrators. */
  static async boxDeciders(db: Db, boxId: string) {
    const keepers = (await db.cashBoxKeeper.findMany({ where: { boxId, user: { isActive: true, deletedAt: null } }, select: { userId: true } })).map((row) => row.userId);
    return keepers.length ? keepers : this.adminIds(db);
  }

  /** Marks the notifications about one event read for everyone (a handover someone already decided). */
  static async settle(db: Db, dedupeKey: string) {
    await db.userNotification.updateMany({ where: { dedupeKey, readAt: null }, data: { readAt: new Date() } });
  }

  static async list(userId: string, options: { limit?: number; unreadOnly?: boolean } = {}) {
    const rows = await prisma.userNotification.findMany({
      where: { userId, createdAt: { gte: notificationCutoff() }, ...(options.unreadOnly ? { readAt: null } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: Math.min(Math.max(options.limit ?? 50, 1), 100), select: notificationSelect,
    });
    return { items: rows.map(serializeNotification), unread: await this.unreadCount(userId) };
  }

  static unreadCount(userId: string) {
    return prisma.userNotification.count({ where: { userId, readAt: null, createdAt: { gte: notificationCutoff() } } });
  }

  static async markRead(userId: string, ids: string[]) {
    // Only unread rows change, so a repeat does not re-send records to the phones.
    await prisma.userNotification.updateMany({ where: { userId, id: { in: ids }, readAt: null }, data: { readAt: new Date() } });
    return { unread: await this.unreadCount(userId) };
  }

  static async markOneRead(userId: string, id: string) {
    const row = await prisma.userNotification.findFirst({ where: { id, userId }, select: { id: true } });
    if (!row) throw new NotFoundError('Notification not found');
    return this.markRead(userId, [id]);
  }

  static async markAllRead(userId: string) {
    await prisma.userNotification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
    return { unread: 0 };
  }

  /** The phone copy: the notification without its owner's other data. Older than the window: gone. */
  static async loadForSync(id: string, now = new Date()) {
    const row = await prisma.userNotification.findUnique({ where: { id }, select: notificationSelect });
    if (!row || row.createdAt < notificationCutoff(now)) return null;
    return serializeNotification(row);
  }
}

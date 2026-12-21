import type { Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { NotificationsService } from '../../notifications/notifications.service';
import { ACTION_LABELS, actionLookups, resolveActionLink } from '../../notifications/action-links';

export const notifiesAction = (type: string) => type in ACTION_LABELS;

function refusalText(result: unknown): string | null {
  if (!result || typeof result !== 'object') return null;
  const value = result as { message?: unknown; code?: unknown; reason?: unknown };
  if (typeof value.message === 'string' && value.message.trim()) return value.message.split(' / ')[0]!.trim();
  if (value.reason === 'PC_ERROR') return 'The shop PC could not apply it after several tries. Check it on the PC before trying again.';
  if (value.reason === 'USER_INACTIVE') return 'This account is no longer active on the shop PC.';
  if (value.reason === 'UNSUPPORTED_ACTION') return 'The shop PC needs an update for this action.';
  return typeof value.code === 'string' ? value.code.replaceAll('_', ' ').toLowerCase() : null;
}

/**
 * The phone user hears what the PC did with their action: received and applied,
 * refused (with the PC's reason), or failed. One per action and outcome; the
 * entity id is the phone's own action id, so the phone links it to its outbox row.
 */
export async function notifyAction(db: Prisma.TransactionClient | typeof prisma,
  action: { id: string; type: string; userId: string; branchId: string; payload?: unknown }, status: string, result: unknown) {
  if (!ACTION_LABELS[action.type]) return;
  const kind = status === 'applied' ? 'ACTION_APPLIED' : status === 'refused' ? 'ACTION_REFUSED' : 'ACTION_FAILED';
  // Names the record and opens its page. A missing record falls back to the generic label; a database error is not hidden.
  const link = await resolveActionLink(db, actionLookups(db), action, status, result, action.payload);
  await NotificationsService.notify(db, [action.userId], {
    kind,
    title: link.title,
    body: status === 'applied' ? (link.amount ? 'Received on the PC' : null) : refusalText(result),
    ...(link.amount ? { amount: link.amount, currency: link.currency } : {}),
    route: link.route,
    branchId: action.branchId, entityType: 'phone_action', entityId: action.id,
    dedupeKey: `action:${action.id}:${status}`,
  });
}

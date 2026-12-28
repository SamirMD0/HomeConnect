import type { Prisma } from '@prisma/client';
import { AUTO_NOTE, noteOr } from '../../lib/automatic-notes';
import { accountingError } from './money';
import { samePosition } from './accounting.service';
import type { StoredAccountingSnapshot } from './types';

type Tx = Prisma.TransactionClient;

/**
 * Admin answer to a NEEDS_REVIEW event: it has no ledger effect. Allowed outright
 * when the event's position did not change; otherwise only with the admin's
 * explicit confirmation. Nothing is posted and no posted entry is touched; the
 * resolution keeps who, when and why.
 */
export async function acceptNoLedgerEffect(tx: Tx, input: { eventId: string; userId: string; reason?: string; confirmed?: boolean }) {
  const reason = noteOr(input.reason, AUTO_NOTE.reviewAccepted);
  const event = await tx.accountingEvent.findUnique({ where: { id: input.eventId }, include: { journals: { select: { id: true } }, resolution: { select: { id: true } } } });
  if (!event) throw accountingError('Accounting event not found', 'الحدث المحاسبي غير موجود');
  const snapshot = event.snapshot as unknown as StoredAccountingSnapshot;
  if (!snapshot.diagnostics?.length || event.journals.length || event.resolution) {
    throw accountingError('Only an unresolved event that needs review can be accepted', 'لا يمكن قبول إلا حدث غير محلول يحتاج إلى مراجعة');
  }
  const zero = samePosition(snapshot.lines ?? [], snapshot.beforeLines ?? []);
  if (!zero && !input.confirmed) {
    throw accountingError('This event changes the ledger position; confirm to accept it with no ledger effect', 'هذا الحدث يغير الرصيد المحاسبي؛ أكّد لقبوله بلا أثر محاسبي',
      { positionChanged: true });
  }
  const resolution = await tx.accountingEventResolution.create({ data: { eventId: event.id, action: 'ACCEPTED_NO_EFFECT', reason, userId: input.userId } });
  return { eventId: event.id, action: resolution.action, positionChanged: !zero, resolvedAt: resolution.resolvedAt.toISOString() };
}

import type { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { AppError } from '../../lib/errors';
import { AUTO_NOTE, noteOr } from '../../lib/automatic-notes';
import { prismaDateToBusinessDate } from '../financial/domain/business-date';
import { rebuildReviewEvent } from './capture-transaction';
import { movedByAccount } from './opening.service';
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

interface RebuildInput { eventId: string; userId: string }
async function rebuildResult(tx: Tx, input: RebuildInput) {
  const done = await rebuildReviewEvent(tx, input);
  const [entries, event, accounts] = await Promise.all([
    tx.journalEntry.findMany({ where: { id: { in: done.entryIds } }, select: { entryDate: true, lines: { select: { accountId: true, side: true, amountUsd: true } } } }),
    tx.accountingEvent.findUniqueOrThrow({ where: { id: done.newEventId }, select: { snapshot: true } }),
    tx.ledgerAccount.findMany({ select: { id: true, code: true, nameEn: true, nameAr: true } }),
  ]);
  const snapshot = event.snapshot as unknown as StoredAccountingSnapshot;
  // Before the opening nothing is posted yet: show what the rebuilt event holds.
  const effect = done.status === 'OFF' ? movedByAccount(snapshot.lines, snapshot.beforeLines, accounts) : movedByAccount(entries.flatMap(entry => entry.lines), [], accounts);
  const shown = { status: done.status, entryDate: entries[0] ? prismaDateToBusinessDate(entries[0].entryDate) : null, effect };
  return { done, shown: { ...shown, hash: createHash('sha256').update(JSON.stringify(shown)).digest('hex') } };
}

/** What a rebuild would post: it is really done, read, and undone, so it cannot differ from the save. */
export async function previewRebuild(tx: Tx, input: RebuildInput) {
  await tx.$executeRawUnsafe('SAVEPOINT rebuild_preview');
  try {
    return { possible: true as const, ...(await rebuildResult(tx, input)).shown };
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return { possible: false as const, message: error.message };
  } finally {
    await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT rebuild_preview');
  }
}

/** Rebuilds and posts; `expected` is the preview the admin saw, refused when the record moved since. */
export async function rebuildAsShown(tx: Tx, input: RebuildInput & { expected?: string }) {
  const { done, shown } = await rebuildResult(tx, input);
  if (input.expected && input.expected !== shown.hash) throw accountingError('The record changed since this page was opened; check the new figures', 'تغيّر السجل منذ فتح الصفحة؛ راجع الأرقام الجديدة');
  return done;
}

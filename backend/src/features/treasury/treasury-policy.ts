import { Prisma, type CashBox } from '@prisma/client';
import { requireCurrentAdmin } from '../../lib/admin-verification';
import { AppError, AuthenticationError, AuthorizationError, NotFoundError, ValidationError } from '../../lib/errors';
import { writeBranch, type BranchScope } from '../branches/branch-scope';
import { todayInBusinessTimezone } from '../financial/domain/business-date';

export type TreasuryTx = Prisma.TransactionClient;

export async function treasuryActor(tx: TreasuryTx, userId: string, branchId: string) {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, username: true, fullName: true, role: true, isActive: true, deletedAt: true } });
  if (!user || !user.isActive || user.deletedAt) throw new AuthenticationError('This account can no longer handle money');
  if (!['ADMIN', 'EMPLOYEE', 'ACCOUNTANT'].includes(user.role)) throw new AuthorizationError();
  const branch = await tx.branch.findUnique({ where: { id: branchId }, select: { isActive: true } });
  if (!branch?.isActive) throw new NotFoundError('Active branch not found');
  if (user.role !== 'ADMIN' && !(await tx.userBranchAccess.findUnique({ where: { userId_branchId: { userId, branchId } } }))) {
    throw new AuthorizationError('You do not have access to this branch');
  }
  return user;
}

export type TreasuryActor = Awaited<ReturnType<typeof treasuryActor>>;

export async function treasuryBoxVisible(tx: TreasuryTx, actor: Pick<TreasuryActor, 'id' | 'role'>, box: Pick<CashBox, 'id' | 'kind' | 'ownerUserId'>) {
  if (actor.role === 'ADMIN') return true;
  if (box.kind === 'CHEQUE_WALLET') return false;
  if (box.kind === 'CUSTODY') return box.ownerUserId === actor.id;
  return Boolean(await tx.cashBoxKeeper.findUnique({ where: { boxId_userId: { boxId: box.id, userId: actor.id } } }));
}

export async function treasuryAdmin(tx: TreasuryTx, userId: string, action: string, recordId?: string) {
  await requireCurrentAdmin(userId, { action, recordType: 'TREASURY', recordId, domainLabel: 'funds box changes' }, tx);
}

export function treasuryWriteBranch(scope: BranchScope) {
  if (scope.mode === 'all') throw new AppError('Select one branch to handle money / اختر فرعًا واحدًا لإجراء حركة مالية', 409, 'BRANCH_SELECTION_REQUIRED');
  return writeBranch(scope);
}

export function staffPaymentDate(actor: {role: string}, date: string) {
  if (actor.role !== 'ADMIN' && date !== todayInBusinessTimezone()) {
    throw new ValidationError('Staff payments must be dated today in the business timezone / يجب تسجيل دفعات الموظفين بتاريخ اليوم حسب توقيت المحل');
  }
}

/** Staff refunds and handovers keep the refusal they always had. */
export const STAFF_CASH_MESSAGE = 'You do not hold enough cash for this refund. Ask an admin to pay it from the branch box. / لا تحمل مبلغًا كافيًا لهذا الرد. اطلب من المسؤول الدفع من صندوق الفرع.';
/** An admin who chose no box pays from their own custody, which must hold the cash. */
export const OWNER_MONEY_ADMIN_ONLY =
  'Only an admin may record owner withdrawals or capital. / يسجّل المدير فقط سحوبات المالك أو رأس المال.';
/** Owner withdrawals and capital are the owner's own money, not shop expenses. */
export function assertExpenseKindAllowed(role: string, kind: 'EXPENSE' | 'OWNER_WITHDRAWAL' | 'CAPITAL_IN') {
  if (role !== 'ADMIN' && kind !== 'EXPENSE') throw new AuthorizationError(OWNER_MONEY_ADMIN_ONLY);
}
export const ADMIN_CUSTODY_CASH_MESSAGE = 'You do not hold enough cash. Choose the branch cash box to pay from. / لا تحمل مبلغًا نقديًا كافيًا. اختر صندوق نقد الفرع للدفع منه.';
/** Only an admin refunds a deposit, so this never sends them to ask an admin. */
export const DEPOSIT_REFUND_CASH_MESSAGE = 'This box does not hold enough money for the refund. Choose another box. / لا يوجد في هذا الصندوق مبلغ كافٍ للرد. اختر صندوقًا آخر.';
/** An expense or an exchange: the person recording it can choose another box. */
export const BOX_CASH_MESSAGE = 'This box does not hold enough money. Choose another box or a smaller amount. / لا يوجد في هذا الصندوق مبلغ كافٍ. اختر صندوقًا آخر أو مبلغًا أصغر.';
export const REVERSAL_CASH_MESSAGE = 'This box no longer holds enough money to take this back. Add money to it first. / لم يعد في هذا الصندوق مبلغ كافٍ لعكس الحركة. أضف إليه مبلغًا أولًا.';
export const CUSTODY_CASH_MESSAGE = 'This custody box does not hold enough cash / لا يوجد في صندوق العهدة هذا مبلغ نقدي كافٍ';

export function treasuryConcurrent(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Cash box changed concurrently; retry the transaction', { code: 'P2034', clientVersion: Prisma.prismaVersion.client });
}

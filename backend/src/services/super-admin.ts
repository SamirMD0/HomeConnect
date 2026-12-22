import { Prisma, Role } from '@prisma/client';
import { AuthorizationError, ValidationError } from '../lib/errors';
import { prisma } from '../lib/prisma';

/** A super admin who can act right now. Never trust a token or a cache for this. */
export const ACTIVE_SUPER_ADMIN = {
  role: Role.ADMIN,
  isSuperAdmin: true,
  isActive: true,
  deletedAt: null,
} satisfies Prisma.UserWhereInput;

export async function isActiveSuperAdmin(userId: string, tx?: Prisma.TransactionClient) {
  return (await (tx ?? prisma).user.count({ where: { ...ACTIVE_SUPER_ADMIN, id: userId } })) === 1;
}

export async function hasActiveSuperAdmin(tx?: Prisma.TransactionClient) {
  return (await (tx ?? prisma).user.count({ where: ACTIVE_SUPER_ADMIN })) > 0;
}

export async function assertSuperAdmin(userId: string, tx?: Prisma.TransactionClient) {
  if (!(await isActiveSuperAdmin(userId, tx))) {
    throw new AuthorizationError('Only a super admin can manage accounts');
  }
}

/** Held until the transaction ends, so changes to who is super admin run one at a time. */
export async function lockSuperAdmins(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('super-admin'))`;
}

/** Call before the account `exceptId` stops being an active super admin. */
export async function assertAnotherSuperAdmin(exceptId: string, tx: Prisma.TransactionClient) {
  await lockSuperAdmins(tx);
  const others = await tx.user.count({ where: { ...ACTIVE_SUPER_ADMIN, id: { not: exceptId } } });
  if (!others) throw new ValidationError('The last active super admin cannot be removed');
}

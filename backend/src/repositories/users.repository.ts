import { prisma } from '../lib/prisma';
import { Prisma } from '@prisma/client';
import { CODE_MAX_TRIES } from '../services/activation-code';

/** The code hash is read only to derive the code state; toAccount drops it. */
const accountSelect = {
  id: true,
  username: true,
  fullName: true,
  role: true,
  isActive: true,
  isSuperAdmin: true,
  passwordSet: true,
  activationCodeHash: true,
  activationExpiresAt: true,
  activationAttempts: true,
  createdAt: true,
  updatedAt: true,
  deletedAt: true,
  branchAccess: {
    select: { branchId: true, branch: { select: { name: true } } },
    orderBy: { branch: { name: 'asc' } },
  },
} satisfies Prisma.UserSelect;

type AccountRow = Prisma.UserGetPayload<{ select: typeof accountSelect }>;

function codeState(row: AccountRow) {
  if (!row.activationCodeHash) return 'NONE' as const;
  if (row.activationAttempts >= CODE_MAX_TRIES) return 'CANCELLED' as const;
  if (!row.activationExpiresAt || row.activationExpiresAt <= new Date()) return 'EXPIRED' as const;
  return 'PENDING' as const;
}

function toAccount(row: AccountRow) {
  const { activationCodeHash, activationExpiresAt, activationAttempts, passwordSet, branchAccess, ...account } = row;
  return {
    ...account,
    status: !row.isActive ? ('DEACTIVATED' as const) : passwordSet ? ('ACTIVE' as const) : ('WAITING' as const),
    codeState: codeState(row),
    codeExpiresAt: activationCodeHash ? activationExpiresAt : null,
    branches: branchAccess.map((grant) => ({ id: grant.branchId, name: grant.branch.name })),
  };
}

export type Account = ReturnType<typeof toAccount>;

export class UsersRepository {
  static async findById(id: string, tx?: Prisma.TransactionClient) {
    const row = await (tx ?? prisma).user.findUnique({ where: { id }, select: accountSelect });
    return row && toAccount(row);
  }

  static async findByUsername(username: string, tx?: Prisma.TransactionClient) {
    return (tx ?? prisma).user.findUnique({ where: { username }, select: { id: true } });
  }

  static async findAll(skip?: number, take?: number) {
    const rows = await prisma.user.findMany({
      where: { deletedAt: null },
      skip,
      take,
      select: accountSelect,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toAccount);
  }

  static async create(data: Prisma.UserCreateInput, tx?: Prisma.TransactionClient) {
    return toAccount(await (tx ?? prisma).user.create({ data, select: accountSelect }));
  }

  static async update(id: string, data: Prisma.UserUpdateInput, tx?: Prisma.TransactionClient) {
    return toAccount(await (tx ?? prisma).user.update({ where: { id }, data, select: accountSelect }));
  }
}

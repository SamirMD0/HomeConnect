import { Prisma, Role } from '@prisma/client';
import bcrypt from 'bcrypt';
import { randomBytes } from 'node:crypto';
import { BranchesRepository } from '../features/branches/branches.repository';
import { runFinancialTransaction } from '../features/financial/infrastructure/transaction';
import { requestWorkerCycle } from '../features/sync/worker/worker-control';
import { NotFoundError, ValidationError } from '../lib/errors';
import { invalidateUserSessionStatus } from '../lib/user-session-status';
import { UsersRepository, type Account } from '../repositories/users.repository';
import { issueCode, NO_CODE } from './activation-code';
import { assertAnotherSuperAdmin, assertSuperAdmin, lockSuperAdmins } from './super-admin';

export interface CreateAccountInput {
  username: string;
  fullName: string;
  role: Role;
  branchIds?: string[];
}

export interface UpdateAccountInput {
  fullName?: string;
  role?: Role;
  isActive?: boolean;
  branchIds?: string[];
  isSuperAdmin?: boolean;
}

/** Every account change: one at a time, by someone who is a super admin at that moment. */
function changeAccounts<T>(actorId: string, operation: (tx: Prisma.TransactionClient) => Promise<T>) {
  return runFinancialTransaction(async (tx) => {
    await lockSuperAdmins(tx);
    await assertSuperAdmin(actorId, tx);
    return operation(tx);
  });
}

async function liveAccount(id: string, tx?: Prisma.TransactionClient) {
  const account = await UsersRepository.findById(id, tx);
  if (!account || account.deletedAt) throw new NotFoundError('User not found');
  return account;
}

async function setBranches(
  userId: string,
  branchIds: string[],
  current: string[],
  actorId: string,
  tx: Prisma.TransactionClient,
) {
  const wanted = [...new Set(branchIds)];
  if (!wanted.length) throw new ValidationError('Choose at least one branch');
  const branches = await BranchesRepository.findByIds(wanted, tx);
  if (branches.length !== wanted.length) throw new ValidationError('One or more branches do not exist');
  // A grant that already exists may stay on a branch that was closed later.
  if (branches.some((branch) => !branch.isActive && !current.includes(branch.id))) {
    throw new ValidationError('Inactive branches cannot be granted');
  }
  await BranchesRepository.replaceUserAccess(userId, wanted, actorId, tx);
}

/** What the activity log keeps about an account: never a password or a code. */
const summary = (account: Account) => ({
  username: account.username,
  fullName: account.fullName,
  role: account.role,
  isActive: account.isActive,
  isSuperAdmin: account.isSuperAdmin,
  branchIds: account.branches.map((branch) => branch.id),
});

function record(
  tx: Prisma.TransactionClient,
  actorId: string,
  action: string,
  userId: string,
  details: Prisma.InputJsonObject,
) {
  return tx.activityLog.create({
    data: { branchId: null, userId: actorId, action, entityType: 'User', entityId: userId, details },
  });
}

export class UsersService {
  /** The account has no usable password until its code is used. */
  static async createUser(input: CreateAccountInput, actorId: string) {
    const username = input.username.trim();
    const password = await bcrypt.hash(randomBytes(32).toString('hex'), 12);
    const { code, fields } = await issueCode();

    const user = await changeAccounts(actorId, async (tx) => {
      if (await UsersRepository.findByUsername(username, tx)) {
        throw new ValidationError('Username already exists');
      }
      const created = await UsersRepository.create(
        { username, fullName: input.fullName, role: input.role, password, passwordSet: false, ...fields },
        tx,
      );
      // Admins work in every branch and hold no grants.
      if (input.role !== Role.ADMIN) {
        await setBranches(created.id, input.branchIds ?? [], [], actorId, tx);
      }
      const account = await liveAccount(created.id, tx);
      await record(tx, actorId, 'USER_CREATED', account.id, summary(account));
      return account;
    });
    requestWorkerCycle();
    return { user, code, expiresAt: fields.activationExpiresAt };
  }

  static async listUsers(skip?: number, take?: number) {
    return UsersRepository.findAll(skip, take);
  }

  static async getUser(id: string) {
    return liveAccount(id);
  }

  static async updateUser(id: string, data: UpdateAccountInput, actorId: string) {
    if (id === actorId && data.isActive === false) {
      throw new ValidationError('You cannot deactivate your own account');
    }

    const updated = await changeAccounts(actorId, async (tx) => {
      const before = await liveAccount(id, tx);
      const role = data.role ?? before.role;
      const isActive = data.isActive ?? before.isActive;
      if (data.isSuperAdmin && (role !== Role.ADMIN || !isActive)) {
        throw new ValidationError('Only an active admin can be a super admin');
      }
      const isSuperAdmin = role === Role.ADMIN && (data.isSuperAdmin ?? before.isSuperAdmin);
      if (before.isSuperAdmin && before.isActive && !(isSuperAdmin && isActive)) {
        await assertAnotherSuperAdmin(id, tx);
      }

      if (role !== Role.ADMIN && (data.branchIds || before.role === Role.ADMIN)) {
        const current = before.branches.map((branch) => branch.id);
        // Grants left from before a promotion are not a choice made now.
        await setBranches(id, data.branchIds ?? [], current, actorId, tx);
      }

      await UsersRepository.update(
        id,
        {
          ...(data.fullName ? { fullName: data.fullName } : {}),
          role,
          isActive,
          isSuperAdmin,
          ...(isActive ? {} : NO_CODE),
          ...(!isActive && before.isActive ? { credentialVersion: { increment: 1 } } : {}),
        },
        tx,
      );
      const after = await liveAccount(id, tx);
      await record(tx, actorId, 'USER_UPDATED', id, { before: summary(before), after: summary(after) });
      return after;
    });
    invalidateUserSessionStatus(id);
    requestWorkerCycle();
    return updated;
  }

  /** A new code replaces the old one. The current password keeps working until it is used. */
  static async issueAccessCode(id: string, actorId: string) {
    const { code, fields } = await issueCode();
    const user = await changeAccounts(actorId, async (tx) => {
      const account = await liveAccount(id, tx);
      if (!account.isActive) throw new ValidationError('Activate the account before making a code');
      const updated = await UsersRepository.update(id, { ...fields, credentialVersion: { increment: 1 } }, tx);
      await record(tx, actorId, 'USER_CODE_ISSUED', id, { username: account.username });
      return updated;
    });
    // Sent at once, so the code also works on a phone.
    requestWorkerCycle();
    return { user, code, expiresAt: fields.activationExpiresAt };
  }

  static async deactivateUser(id: string, actorId: string) {
    if (id === actorId) {
      throw new ValidationError('You cannot deactivate your own account');
    }

    const deleted = await changeAccounts(actorId, async (tx) => {
      const before = await liveAccount(id, tx);
      if (before.isSuperAdmin && before.isActive) await assertAnotherSuperAdmin(id, tx);
      const after = await UsersRepository.update(id, { deletedAt: new Date(), isActive: false, ...NO_CODE,
        credentialVersion: { increment: 1 } }, tx);
      await record(tx, actorId, 'USER_DELETED', id, summary(before));
      return after;
    });
    invalidateUserSessionStatus(id);
    requestWorkerCycle();
    return deleted;
  }
}

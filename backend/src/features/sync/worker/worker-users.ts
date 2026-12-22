import { createHash } from 'node:crypto';
import type { Prisma, SyncWorkerState } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { BranchesService } from '../../branches/branches.service';
import { RelayFailure, type WorkerRelay } from './relay-client';

/** The relay refuses a whole list over one longer name; old rows have no limit. */
export const relayName = (name: string) => name.slice(0, 200).replace(/[\uD800-\uDBFF]$/, '');

/** Every live user with the branches they may use now, in a stable order. */
export async function listAccounts() {
  const users = (await prisma.user.findMany({ where: { deletedAt: null },
    select: { id: true, username: true, fullName: true, role: true, isActive: true } }))
    .sort((a, b) => a.id < b.id ? -1 : 1);
  // Admins all reach the same branches: ask once. Grants are read in one query.
  const admin = users.find(user => user.role === 'ADMIN');
  const all = admin ? await BranchesService.accessibleBranches({ userId: admin.id, role: admin.role }) : [];
  const grants = await prisma.userBranchAccess.findMany({ where: { branch: { isActive: true } }, select: { userId: true, branchId: true } });
  return users.map(user => ({
    id: user.id, username: user.username,
    // Installed apps reject a blank name.
    fullName: relayName(user.fullName.trim() ? user.fullName : user.username),
    role: user.role,
    branchIds: (user.role === 'ADMIN' ? all.map(branch => branch.id)
      : grants.filter(grant => grant.userId === user.id).map(grant => grant.branchId)).sort(),
    active: user.isActive,
  }));
}

/**
 * Sends the complete list when it differs from the last one the relay accepted,
 * so idle cycles make no request and no Neon write.
 */
export async function pushUsers(
  state: Pick<SyncWorkerState, 'usersPushedHash'>,
  relay: Pick<WorkerRelay, 'request'>,
  save: (data: Prisma.SyncWorkerStateUpdateInput) => Promise<unknown>,
  list: () => Promise<unknown[]> = listAccounts,
) {
  const users = await list();
  const hash = createHash('sha256').update(JSON.stringify(users)).digest('hex');
  if (hash === state.usersPushedHash) return;
  // An older relay has no account route; the next cycle asks again.
  const capabilities = await relay.request('/capabilities').catch(error => {
    if (error instanceof RelayFailure && error.status === 404) return null;
    throw error;
  });
  if (capabilities?.relayUsers !== true) return;
  await relay.request('/users', { users });
  await save({ usersPushedHash: hash });
}

import { createHash } from 'node:crypto';
import type { Prisma, SyncWorkerState } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { BranchesService } from '../../branches/branches.service';
import { RelayFailure, type WorkerRelay } from './relay-client';
import { CODE_MAX_TRIES } from '../../../services/activation-code';

/** What the relay said it can do, and the id of its key when phones may sign in. */
export interface RelaySupport {
  capabilities: { relayUsers?: boolean; relayLogin?: boolean } | null;
  keyId: string | null;
}

/** The relay refuses a whole list over one longer name; old rows have no limit. */
export const relayName = (name: string) => name.slice(0, 200).replace(/[\uD800-\uDBFF]$/, '');

/**
 * Every live user with the branches they may use now, in a stable order. With
 * `credentials`, also what a phone needs to sign them in: only for a relay that
 * asks, as an older one refuses unknown fields.
 */
export async function listAccounts(credentials = false) {
  const users = (await prisma.user.findMany({ where: { deletedAt: null },
    select: { id: true, username: true, fullName: true, role: true, isActive: true,
      ...(credentials ? { password: true, passwordSet: true, credentialVersion: true, activationCodeHash: true,
        activationExpiresAt: true, activationAttempts: true } : {}) } }))
    .sort((a, b) => a.id < b.id ? -1 : 1);
  // Admins all reach the same branches: ask once. Grants are read in one query.
  const admin = users.find(user => user.role === 'ADMIN');
  const all = admin ? await BranchesService.accessibleBranches({ userId: admin.id, role: admin.role }) : [];
  const grants = await prisma.userBranchAccess.findMany({ where: { branch: { isActive: true } }, select: { userId: true, branchId: true } });
  const signIn = (user: typeof users[number]) => {
    if (!credentials) return {};
    const code = user.activationCodeHash && user.activationAttempts < CODE_MAX_TRIES
      && user.activationExpiresAt && user.activationExpiresAt > new Date() ? user.activationCodeHash : null;
    return { passwordHash: user.passwordSet ? user.password : null, codeHash: code,
      codeExpiresAt: code ? user.activationExpiresAt!.toISOString() : null, credentialVersion: user.credentialVersion };
  };
  return users.map(user => ({
    ...signIn(user),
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
  list: (credentials?: boolean) => Promise<unknown[]> = listAccounts,
  support?: RelaySupport,
) {
  const users = await list(support?.capabilities?.relayLogin === true);
  // The key id is part of the list: a changed or lost key makes the PC send again.
  const hash = createHash('sha256').update(JSON.stringify(users) + (support?.keyId ?? '')).digest('hex');
  if (hash === state.usersPushedHash) return;
  // An older relay has no account route; the next cycle asks again.
  const capabilities = support ? support.capabilities : await relay.request('/capabilities').catch(error => {
    if (error instanceof RelayFailure && error.status === 404) return null;
    throw error;
  });
  if (capabilities?.relayUsers !== true) return;
  await relay.request('/users', { users });
  await save({ usersPushedHash: hash });
}

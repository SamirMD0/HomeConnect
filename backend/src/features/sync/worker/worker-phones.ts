import type { Prisma, SyncWorkerState } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { CODE_MAX_TRIES, NO_CODE } from '../../../services/activation-code';
import { NotificationsService } from '../../notifications/notifications.service';
import { RelayFailure, type WorkerRelay } from './relay-client';
import { pushUsers, type RelaySupport } from './worker-users';

interface Waiting {
  keyId: string;
  passwords: { id: string; version: number; hash: string }[];
  cancelledCodes: { id: string; version: number }[];
  newDevices: { id: string; userId: string; name: string }[];
}
const usable = { isActive: true, deletedAt: null };

/**
 * Saves what happened on phones while this PC was away: passwords chosen with a
 * code, codes cancelled by wrong tries and new phones. Every write is conditional
 * on the version it was made for, so a crash and a repeat change nothing and a
 * newer reset on this PC wins.
 */
export async function collectFromPhones(relay: Pick<WorkerRelay, 'request'>): Promise<RelaySupport> {
  const capabilities = await relay.request('/capabilities').catch(error => {
    if (error instanceof RelayFailure && error.status === 404) return null;
    throw error;
  });
  if (capabilities?.relayLogin !== true) return { capabilities, keyId: null };
  const waiting = await relay.request('/users/pending') as Waiting;

  for (const { id, version, hash } of waiting.passwords) {
    await prisma.$transaction(async tx => {
      const saved = await tx.user.updateMany({
        where: { ...usable, id, credentialVersion: version },
        data: { ...NO_CODE, password: hash, passwordSet: true, failedLoginAttempts: 0, lockedUntil: null,
          credentialVersion: { increment: 1 } },
      });
      if (saved.count) await tx.activityLog.create({
        data: { branchId: null, userId: id, action: 'USER_PASSWORD_SET_WITH_CODE', entityType: 'User', entityId: id, details: { from: 'phone' } },
      });
    });
  }
  for (const { id, version } of waiting.cancelledCodes) {
    await prisma.user.updateMany({
      where: { ...usable, id, credentialVersion: version, activationCodeHash: { not: null } },
      data: { activationAttempts: CODE_MAX_TRIES },
    });
  }
  if (waiting.newDevices.length) {
    const admins = await NotificationsService.adminIds(prisma);
    const names = new Map((await prisma.user.findMany({
      where: { id: { in: waiting.newDevices.map(device => device.userId) } }, select: { id: true, fullName: true, username: true },
    })).map(user => [user.id, user.fullName.trim() || user.username]));
    for (const device of waiting.newDevices) {
      const name = names.get(device.userId);
      // One key per phone: announcing again after a crash writes nothing.
      if (name) await NotificationsService.notify(prisma, admins, {
        kind: 'NEW_PHONE', title: `${name} signed in on a new phone: ${device.name}`,
        entityType: 'User', entityId: device.userId, dedupeKey: `new-phone:${device.id}`,
      });
    }
    await relay.request('/users/announced', { ids: waiting.newDevices.map(device => device.id) });
  }
  return { capabilities, keyId: waiting.keyId };
}

/** Collects first, then sends the accounts. A failed collection does not hold back access changes. */
export async function syncAccounts(
  state: Pick<SyncWorkerState, 'usersPushedHash'>,
  relay: Pick<WorkerRelay, 'request'>,
  save: (data: Prisma.SyncWorkerStateUpdateInput) => Promise<unknown>,
) {
  let support: RelaySupport | undefined;
  let failure: { error: unknown } | undefined;
  try { support = await collectFromPhones(relay); } catch (error) {
    if (error instanceof RelayFailure && error.code === 'NOT_MAIN_PC') throw error;
    failure = { error };
  }
  await pushUsers(state, relay, save, undefined, support);
  if (failure) throw failure.error;
}

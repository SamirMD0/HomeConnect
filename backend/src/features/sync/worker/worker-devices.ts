import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { installationId } from './installation-id';
import { requestWorkerCycle } from './worker-control';
import { relayName } from './worker-users';
import { syncAccounts } from './worker-phones';
import { AppError, ValidationError } from '../../../lib/errors';
import { BranchesService } from '../../branches/branches.service';
import { workerState, relayUrlSchema } from './worker-settings';
import { decryptWorkerSecret } from './worker-secret';
import { deviceRole } from '../device-role';
import { RelayFailure, WorkerRelay } from './relay-client';

// z.guid(): shop ids are UUID-shaped but not always RFC 4122 (see relay/inputs.ts).
export const pairDeviceSchema = z.object({
  userId: z.guid(), name: z.string().trim().min(1).max(200),
  branchIds: z.array(z.guid()).min(1).max(100).refine(ids => new Set(ids).size === ids.length),
}).strict();
async function configuredRelay() {
  const state = await workerState();
  if (!state.relayUrl || !state.workerSecretEncrypted) throw new ValidationError('Save the relay address and worker secret first.');
  const url = relayUrlSchema.parse(state.relayUrl);
  if (!url.startsWith('https://')) throw new ValidationError('Phone pairing requires an HTTPS relay address.');
  return { state, url, client: new WorkerRelay(url, decryptWorkerSecret(state.workerSecretEncrypted), Date.now() + 75000) };
}
export async function pairingOptions() {
  const users = await prisma.user.findMany({ where: { isActive: true, deletedAt: null }, select: { id: true, fullName: true, username: true, role: true } });
  return Promise.all(users.map(async user => ({ ...user, branches: await BranchesService.accessibleBranches({ userId: user.id, role: user.role }) })));
}
export async function pairDevice(input: z.infer<typeof pairDeviceSchema>) {
  const user = await prisma.user.findFirst({ where: { id: input.userId, isActive: true, deletedAt: null }, select: { id: true, fullName: true, role: true } });
  if (!user) throw new ValidationError('Choose an active user.');
  const branches = await BranchesService.accessibleBranches({ userId: user.id, role: user.role });
  if (!input.branchIds.every(id => branches.some(branch => branch.id === id))) throw new AppError('Choose branches this user can access.', 403, 'BRANCH_ACCESS_DENIED');
  const { state, url, client } = await configuredRelay();
  // The relay must know the account first: a phone it cannot find is told it was revoked.
  await syncAccounts(state, client, data => prisma.syncWorkerState.updateMany({
    where: { id: 1, relayUrl: state.relayUrl, workerSecretEncrypted: state.workerSecretEncrypted }, data }));
  const deviceId = randomUUID(), token = randomBytes(32).toString('base64url');
  await client.request('/devices', { id: deviceId, userId: user.id, userName: relayName(user.fullName),
    role: deviceRole(user.role), branchIds: input.branchIds, name: input.name, tokenSha256: createHash('sha256').update(token).digest('hex') });
  // Deliberately never save the token or payload in the PC database.
  return { v: 1 as const, relay: url, deviceId, token, userId: user.id, userName: user.fullName, role: deviceRole(user.role), branchIds: input.branchIds };
}
/**
 * Binds the relay to this PC in place of the old one, then sends everything
 * again: the relay holds the other PC's data, accounts and sync counter.
 */
export async function makeMainPc() {
  if (!installationId()) throw new ValidationError('Only the installed app can be the main PC.');
  const { client } = await configuredRelay();
  try {
    await client.request('/installation/claim', {});
  } catch (error) {
    if (error instanceof RelayFailure && error.status === 404)
      throw new AppError('The cloud relay has not been updated yet. Try again after its deploy finishes.', 503, 'RELAY_OUTDATED');
    throw error;
  }
  // lastCycleAt is cleared so a refused cycle still finishing cannot hold the next one back.
  await prisma.syncWorkerState.update({ where: { id: 1 }, data: { usersPushedHash: null, snapshotDone: false,
    snapshotProgress: Prisma.DbNull, lastError: null, lastCycleAt: null } });
  requestWorkerCycle();
  return { main: true };
}
export async function pairedDevices() { return (await configuredRelay()).client.request('/devices'); }
/** The relay's Neon usage estimate. Called only when the Settings panel opens (each call wakes Neon). */
export async function relayUsageEstimate() {
  const usage = await (await configuredRelay()).client.request('/usage') as { estimate?: unknown };
  return usage.estimate ?? null;
}
export async function revokeDevice(id: string) { return (await configuredRelay()).client.request(`/devices/${id}/revoke`, {}); }
/** Removes a revoked phone from the relay. Phones with actions still waiting for the PC stay. */
export async function deleteDevice(id: string) {
  const { client } = await configuredRelay();
  try {
    return await client.request(`/devices/${id}/delete`, {});
  } catch (error) {
    if (!(error instanceof RelayFailure)) throw error;
    if (error.code === 'DEVICE_NOT_FOUND') return { id, deleted: true, actionsRemoved: 0 };
    if (error.code === 'DEVICE_NOT_REVOKED') throw new AppError('Revoke this phone before deleting it.', 409, error.code);
    if (error.code === 'DEVICE_HAS_WAITING_ACTIONS')
      throw new AppError('This phone still has actions waiting for the PC. Delete it after they finish syncing.', 409, error.code);
    // An older relay does not know the route yet; its automatic deploy adds it.
    if (error.status === 404)
      throw new AppError('The cloud relay has not been updated yet. Try again after its deploy finishes.', 503, 'RELAY_OUTDATED');
    throw error;
  }
}


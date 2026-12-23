import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ users: vi.fn(), access: vi.fn(), branches: vi.fn() }));
vi.mock('../../../lib/prisma', () => ({ prisma: { user: { findMany: db.users }, userBranchAccess: { findMany: db.access } } }));
vi.mock('../../branches/branches.service', () => ({ BranchesService: { accessibleBranches: db.branches } }));

import { listAccounts, pushUsers } from './worker-users';
import { RelayFailure, WorkerRelay } from './relay-client';

// Real shop ids are UUID-shaped, not RFC 4122.
const ids = ['de9fa656-1fa7-579a-0c16-63cd6cbbed95', '11111111-1111-4111-8111-111111111111'];
const accounts = [
  { id: ids[0], username: 'Owner', fullName: 'Owner', role: 'ADMIN', branchIds: ids, active: true },
  { id: ids[1], username: 'cost', fullName: 'Accountant Advance Cost', role: 'ACCOUNTANT', branchIds: [], active: false },
];

/** A relay client over a fake network, so the real body rewrites run. */
function relay(options: { relayUsers?: boolean; fail?: boolean } = {}) {
  const sent: { path: string; body: unknown }[] = [];
  const client = new WorkerRelay('https://relay.example', 'secret', Date.now() + 60000, (async (url: string, init: RequestInit) => {
    const path = String(url).split('/relay/v1/worker')[1];
    sent.push({ path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (path === '/capabilities') return Response.json(options.relayUsers === false ? {} : { relayUsers: true });
    return options.fail ? Response.json({ error: { code: 'DOWN' } }, { status: 500 }) : Response.json({ stored: 2 });
  }) as typeof fetch);
  return { client, sent };
}
const list = async () => accounts;

describe('the PC sends its account list', () => {
  const save = vi.fn();
  beforeEach(() => vi.clearAllMocks());
  const hashAfterSending = async () => {
    const { client } = relay();
    await pushUsers({ usersPushedHash: null }, client, save, list);
    const hash = save.mock.calls[0][0].usersPushedHash as string;
    save.mockClear();
    return hash;
  };

  it('arrives at the relay unchanged, then saves the hash', async () => {
    const { client, sent } = relay();
    await pushUsers({ usersPushedHash: null }, client, save, list);
    expect(sent.map(call => call.path)).toEqual(['/capabilities', '/users']);
    expect(sent[1].body).toEqual({ users: accounts });
    expect(save).toHaveBeenCalledWith({ usersPushedHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  it('sends nothing at all for an unchanged list', async () => {
    const usersPushedHash = await hashAfterSending();
    const { client, sent } = relay();
    await pushUsers({ usersPushedHash }, client, save, list);
    expect(sent).toEqual([]);
    expect(save).not.toHaveBeenCalled();
  });

  it('keeps the hash unsaved when the relay does not accept, so it retries', async () => {
    const { client } = relay({ fail: true });
    await expect(pushUsers({ usersPushedHash: null }, client, save, list)).rejects.toBeInstanceOf(RelayFailure);
    expect(save).not.toHaveBeenCalled();
  });

  it('skips a relay that does not take accounts yet', async () => {
    const { client, sent } = relay({ relayUsers: false });
    await pushUsers({ usersPushedHash: null }, client, save, list);
    expect(sent.map(call => call.path)).toEqual(['/capabilities']);
    expect(save).not.toHaveBeenCalled();
  });

  it('lists live users with sorted ids: admins get every active branch, others their grants', async () => {
    db.users.mockResolvedValue([
      { id: ids[1], username: 'clerk', fullName: ' ', role: 'EMPLOYEE', isActive: false },
      { id: ids[0], username: 'Owner', fullName: 'Owner', role: 'ADMIN', isActive: true },
      { id: '00000000-0000-4000-8000-000000000000', username: 'boss2', fullName: 'Second', role: 'ADMIN', isActive: true },
    ]);
    db.branches.mockResolvedValue([{ id: ids[0] }, { id: ids[1] }]);
    db.access.mockResolvedValue([{ userId: ids[1], branchId: ids[0] }]);
    const result = await listAccounts();
    expect(result.map(account => account.username)).toEqual(['boss2', 'clerk', 'Owner']);
    expect(result[2].branchIds).toEqual([ids[1], ids[0]]);
    // A blank name would make the installed app reject /me.
    expect(result[1]).toMatchObject({ fullName: 'clerk', active: false, branchIds: [ids[0]] });
    expect(db.branches).toHaveBeenCalledTimes(1);
    expect(db.users.mock.calls[0][0].where).toEqual({ deletedAt: null });
    expect(db.access.mock.calls[0][0].where).toEqual({ branch: { isActive: true } });
  });
});

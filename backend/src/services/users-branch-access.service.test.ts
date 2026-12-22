import { beforeEach, describe, expect, it, vi } from 'vitest';
const { repo, branchRepo, tx, transaction, invalidate } = vi.hoisted(() => ({
  transaction: vi.fn(),
  invalidate: vi.fn(),
  repo: { findByUsername: vi.fn(), create: vi.fn(), findById: vi.fn(), update: vi.fn() },
  branchRepo: { findByIds: vi.fn(), replaceUserAccess: vi.fn() },
  tx: { activityLog: { create: vi.fn() } },
}));
vi.mock('../repositories/users.repository', () => ({ UsersRepository: repo }));
vi.mock('../features/branches/branches.repository', () => ({ BranchesRepository: branchRepo }));
vi.mock('bcrypt', () => ({ default: { hash: vi.fn().mockResolvedValue('hash') } }));
vi.mock('../features/financial/infrastructure/transaction', () => ({
  runFinancialTransaction: transaction,
}));
vi.mock('../lib/user-session-status', () => ({ invalidateUserSessionStatus: invalidate }));
vi.mock('./super-admin', () => ({
  assertSuperAdmin: vi.fn(),
  assertAnotherSuperAdmin: vi.fn(),
  lockSuperAdmins: vi.fn(),
}));
import { UsersService } from './users.service';
const employee = {
  id: 'new-employee',
  role: 'EMPLOYEE',
  username: 'new',
  fullName: 'New employee',
  isActive: true,
  isSuperAdmin: false,
  branches: [],
  deletedAt: null,
};
const input = { username: 'new', fullName: 'New employee', role: 'EMPLOYEE' as const, branchIds: ['main'] };
const active = (id: string) => ({ id, isActive: true });
describe('new account branch access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    transaction.mockImplementation((operation: (client: unknown) => Promise<unknown>) =>
      operation(tx)
    );
    invalidate.mockReset();
    repo.findByUsername.mockResolvedValue(null);
    repo.create.mockResolvedValue(employee);
    repo.findById.mockResolvedValue(employee);
    branchRepo.findByIds.mockImplementation(async (ids: string[]) => ids.map(active));
  });
  it('grants the chosen branches inside the creation transaction', async () => {
    await UsersService.createUser(input, 'owner');
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ role: 'EMPLOYEE', passwordSet: false }), tx);
    expect(branchRepo.replaceUserAccess).toHaveBeenCalledWith(employee.id, ['main'], 'owner', tx);
  });
  it.each(['EMPLOYEE', 'ACCOUNTANT'] as const)('never creates a %s who sees nothing', async (role) => {
    await expect(UsersService.createUser({ ...input, role, branchIds: [] }, 'owner')).rejects.toThrow('at least one branch');
  });
  it('does not grant administrators', async () => {
    repo.findById.mockResolvedValue({ ...employee, role: 'ADMIN' });
    await UsersService.createUser({ ...input, role: 'ADMIN' }, 'owner');
    expect(branchRepo.replaceUserAccess).not.toHaveBeenCalled();
  });
  it('rejects a missing or closed branch', async () => {
    branchRepo.findByIds.mockResolvedValue([]);
    await expect(UsersService.createUser(input, 'owner')).rejects.toThrow(/do not exist/);
    branchRepo.findByIds.mockResolvedValue([{ id: 'main', isActive: false }]);
    await expect(UsersService.createUser(input, 'owner')).rejects.toThrow(/Inactive/);
    expect(branchRepo.replaceUserAccess).not.toHaveBeenCalled();
  });
  it('reactivating an employee leaves existing grants untouched', async () => {
    repo.findById.mockResolvedValue({ ...employee, isActive: false });
    repo.update.mockResolvedValue(employee);
    await UsersService.updateUser(employee.id, { isActive: true }, 'owner');
    expect(branchRepo.replaceUserAccess).not.toHaveBeenCalled();
  });
});

interface StoredUser {
  id: string;
  username: string;
  fullName: string;
  role: 'ADMIN' | 'EMPLOYEE';
  isActive: boolean;
}
interface StoredGrant {
  userId: string;
  branchId: string;
  grantedById: string;
  grantedAt: string;
}

describe('employee access on role changes', () => {
  let persisted: StoredUser;
  let pending: StoredUser | null;
  let grants: StoredGrant[];
  let pendingGrants: StoredGrant[];
  let committed: boolean;
  beforeEach(() => {
    vi.clearAllMocks();
    persisted = { ...employee, role: 'ADMIN' };
    pending = null;
    grants = [];
    pendingGrants = [];
    committed = false;
    repo.findById.mockImplementation((_id: string, client?: unknown) =>
      Promise.resolve({ ...(client === tx ? pending! : persisted), isSuperAdmin: false, deletedAt: null, branches: [] })
    );
    repo.update.mockImplementation((_id: string, data: Partial<StoredUser>, client?: unknown) => {
      const updated = { ...(client === tx ? pending! : persisted), ...data };
      if (client === tx) pending = updated;
      else persisted = updated; // An accidental non-transactional update must fail the rollback test.
      return Promise.resolve(updated);
    });
    branchRepo.findByIds.mockImplementation(async (ids: string[]) => ids.map(active));
    branchRepo.replaceUserAccess.mockImplementation(async (userId: string, ids: string[], grantedById: string) => {
      pendingGrants = ids.map((branchId) => ({ userId, branchId, grantedById, grantedAt: 'new grant' }));
    });
    transaction.mockImplementation(async (operation: (client: unknown) => Promise<unknown>) => {
      pending = { ...persisted };
      pendingGrants = [...grants];
      try {
        const result = await operation(tx);
        persisted = { ...pending };
        grants = [...pendingGrants];
        committed = true;
        return result;
      } finally {
        pending = null;
      }
    });
    invalidate.mockImplementation(() => {
      expect(committed).toBe(true);
    });
  });
  it('ADMIN to EMPLOYEE grants the chosen branch in the role-update transaction and invalidates only after commit', async () => {
    await UsersService.updateUser(persisted.id, { role: 'EMPLOYEE', branchIds: ['main'] }, 'owner');
    expect(repo.update).toHaveBeenCalledWith(persisted.id, expect.objectContaining({ role: 'EMPLOYEE', isSuperAdmin: false }), tx);
    expect(persisted.role).toBe('EMPLOYEE');
    expect(grants).toEqual([
      { userId: persisted.id, branchId: 'main', grantedById: 'owner', grantedAt: 'new grant' },
    ]);
    expect(invalidate).toHaveBeenCalledExactlyOnceWith(persisted.id);
  });
  it('ADMIN to EMPLOYEE without a branch changes nothing and does not invalidate the session', async () => {
    await expect(
      UsersService.updateUser(persisted.id, { role: 'EMPLOYEE' }, 'owner')
    ).rejects.toThrow('at least one branch');
    expect(persisted.role).toBe('ADMIN');
    expect(committed).toBe(false);
    expect(grants).toEqual([]);
    expect(invalidate).not.toHaveBeenCalled();
  });
  it('EMPLOYEE to ADMIN preserves existing grants without grant calls', async () => {
    persisted.role = 'EMPLOYEE';
    const existing = {
      userId: persisted.id,
      branchId: 'old',
      grantedById: 'original',
      grantedAt: 'original time',
    };
    grants = [existing];
    await UsersService.updateUser(persisted.id, { role: 'ADMIN' }, 'owner');
    expect(persisted.role).toBe('ADMIN');
    expect(grants).toEqual([existing]);
    expect(branchRepo.replaceUserAccess).not.toHaveBeenCalled();
  });
  it('a fullName update without a role change makes no grant calls', async () => {
    persisted.role = 'EMPLOYEE';
    await UsersService.updateUser(persisted.id, { fullName: 'Renamed employee' }, 'owner');
    expect(persisted.fullName).toBe('Renamed employee');
    expect(persisted.role).toBe('EMPLOYEE');
    expect(branchRepo.replaceUserAccess).not.toHaveBeenCalled();
  });
});

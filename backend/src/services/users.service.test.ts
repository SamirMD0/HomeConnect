import { Role } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invalidateUserSessionStatus } from '../lib/user-session-status';
import { UsersRepository } from '../repositories/users.repository';
import { UsersService } from './users.service';
import { requestWorkerCycle } from '../features/sync/worker/worker-control';

vi.mock('../features/sync/worker/worker-control', () => ({ requestWorkerCycle: vi.fn() }));

vi.mock('../repositories/users.repository', () => ({
  UsersRepository: {
    findById: vi.fn(),
    findAll: vi.fn(),
    update: vi.fn(),
  },
}));

vi.mock('../features/financial/infrastructure/transaction', () => ({
  runFinancialTransaction: (operation: (client: unknown) => Promise<unknown>) =>
    operation({ activityLog: { create: vi.fn() } }),
}));

vi.mock('./super-admin', () => ({
  assertSuperAdmin: vi.fn(),
  assertAnotherSuperAdmin: vi.fn(),
  lockSuperAdmins: vi.fn(),
}));

vi.mock('../lib/user-session-status', () => ({
  invalidateUserSessionStatus: vi.fn(),
}));

const admin = {
  id: 'admin-1',
  username: 'admin',
  fullName: 'Administrator',
  role: Role.ADMIN,
  isActive: true,
  isSuperAdmin: false,
  status: 'ACTIVE' as const,
  codeState: 'NONE' as const,
  codeExpiresAt: null,
  branches: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  deletedAt: null,
};

describe('UsersService session invalidation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('invalidates the session cache after updating a user', async () => {
    vi.mocked(UsersRepository.findById).mockResolvedValue(admin);
    vi.mocked(UsersRepository.update).mockResolvedValue({ ...admin, isActive: false });

    await UsersService.updateUser(admin.id, { isActive: false }, 'admin-2');

    expect(invalidateUserSessionStatus).toHaveBeenCalledWith(admin.id);
  });

  it('requests a sync cycle only after a user edit has committed', async () => {
    vi.mocked(UsersRepository.findById).mockResolvedValue(admin);
    vi.mocked(UsersRepository.update).mockImplementationOnce(async () => {
      expect(requestWorkerCycle).not.toHaveBeenCalled();
      return admin;
    });
    await UsersService.updateUser(admin.id, { fullName: 'New name' }, 'admin-2');
    expect(requestWorkerCycle).toHaveBeenCalledOnce();
    vi.mocked(requestWorkerCycle).mockClear();
    vi.mocked(UsersRepository.update).mockRejectedValueOnce(new Error('rolled back'));
    await expect(UsersService.updateUser(admin.id, { fullName: 'Other' }, 'admin-2')).rejects.toThrow('rolled back');
    expect(requestWorkerCycle).not.toHaveBeenCalled();
  });

  it('invalidates the session cache after soft-deleting a user', async () => {
    const employee = { ...admin, id: 'employee-1', role: Role.EMPLOYEE };
    vi.mocked(UsersRepository.findById).mockResolvedValue(employee);
    vi.mocked(UsersRepository.update).mockResolvedValue({ ...employee, isActive: false, deletedAt: new Date() });

    await UsersService.deactivateUser(employee.id, admin.id);

    expect(invalidateUserSessionStatus).toHaveBeenCalledWith(employee.id);
  });
});

describe('UsersService self-deactivation protection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(UsersRepository.findById).mockResolvedValue(admin);
  });

  it('rejects deactivating your own account through update', async () => {
    await expect(
      UsersService.updateUser(admin.id, { isActive: false }, admin.id),
    ).rejects.toThrow('You cannot deactivate your own account');

    expect(UsersRepository.update).not.toHaveBeenCalled();
  });

  it('rejects deleting your own account', async () => {
    await expect(
      UsersService.deactivateUser(admin.id, admin.id),
    ).rejects.toThrow('You cannot deactivate your own account');

    expect(UsersRepository.update).not.toHaveBeenCalled();
  });
});

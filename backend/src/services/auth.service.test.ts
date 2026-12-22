import bcrypt from 'bcrypt';
import { Role } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../lib/prisma';
import { clearUserSessionStatusCache } from '../lib/user-session-status';
import { AuthService } from './auth.service';

vi.unmock('../lib/user-session-status');

vi.mock('bcrypt', () => ({
  default: {
    compare: vi.fn(),
    hash: vi.fn(),
  },
}));

vi.mock('../lib/prisma', () => {
  const prisma={user:{findFirst:vi.fn(),findUnique:vi.fn(),create:vi.fn(),update:vi.fn()},userBranchAccess:{createMany:vi.fn()},branch:{findMany:vi.fn().mockResolvedValue([]),findFirst:vi.fn().mockResolvedValue(null),create:vi.fn()},$transaction:vi.fn(),
    // Every financial transaction ends with the accounting capture; this mocked one has no source changes.
    $executeRaw:vi.fn(),$queryRaw:vi.fn().mockResolvedValue([{id:'1'}]),accountingSourceChange:{findMany:vi.fn().mockResolvedValue([])}};
  prisma.$transaction.mockImplementation((operation:(tx:unknown)=>Promise<unknown>)=>operation(prisma));
  return {prisma};
});

const activeAdmin = {
  id: 'admin-1',
  username: 'admin',
  password: 'hashed-admin-password',
  fullName: 'System Administrator',
  role: Role.ADMIN,
  isActive: true,
  deletedAt: null,
  lockedUntil: null,
  failedLoginAttempts: 0,
};

describe('AuthService setup account', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearUserSessionStatusCache();
    vi.stubEnv('MULTI_BRANCH_SCOPING_ENABLED', 'false');
    vi.mocked(prisma.branch.findMany).mockResolvedValue([]);
    vi.mocked(bcrypt.hash).mockResolvedValue('hashed-new-password' as never);
  });

  it('creates the first administrator when no active admin exists', async () => {
    vi.mocked(prisma.user.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.user.create).mockResolvedValue({
      id: 'admin-1',
      username: 'admin',
      fullName: 'System Administrator',
      role: Role.ADMIN,
    } as never);

    const result = await AuthService.setupAccount({
      username: 'admin',
      passwordString: 'admin1234',
      fullName: 'System Administrator',
    });

    expect(prisma.user.create).toHaveBeenCalledWith({
      data: {
        username: 'admin',
        password: 'hashed-new-password',
        fullName: 'System Administrator',
        role: Role.ADMIN,
        isSuperAdmin: true,
      },
    });
    expect(prisma.branch.create).toHaveBeenCalledWith({data:{code:'MAIN',name:'Main branch',createdById:'admin-1'}});
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.userBranchAccess.createMany).not.toHaveBeenCalled();
    expect(result.user.role).toBe(Role.ADMIN);
    expect(result).toHaveProperty('accessToken');
    expect(result).toHaveProperty('refreshToken');
  });

  it('refuses with 403 once any admin exists, even with an admin password', async () => {
    vi.mocked(prisma.user.findFirst).mockResolvedValue(activeAdmin as never);
    vi.mocked(bcrypt.compare).mockResolvedValue(true as never);

    await expect(
      AuthService.setupAccount({
        username: 'employee',
        passwordString: 'employee1234',
        fullName: 'Employee User',
        adminUsername: 'admin',
        adminPassword: 'admin-password',
      } as never)
    ).rejects.toMatchObject({ statusCode: 403 });

    expect(prisma.user.create).not.toHaveBeenCalled();
  });
});

describe('AuthService refreshToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearUserSessionStatusCache();
  });

  it('rejects refresh for a deactivated user', async () => {
    const { refreshToken } = AuthService.generateTokens('employee-1', Role.EMPLOYEE);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      role: Role.EMPLOYEE,
      isActive: false,
      deletedAt: null,
    } as never);

    await expect(AuthService.refreshToken(refreshToken)).rejects.toThrow(
      'Invalid or expired refresh token',
    );
  });
});

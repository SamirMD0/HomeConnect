import { PrismaClient, Role } from '@prisma/client';
import { randomUUID } from 'crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { branchFixture } from '../../test/branch-fixture';
import { isIsolatedTestDatabase } from '../../test/database';
import { UsersService } from '../../services/users.service';
import { BranchesService } from './branches.service';

const describeDatabase = process.env.RUN_FINANCIAL_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL) ? describe : describe.skip;
const prisma = new PrismaClient();

describeDatabase('accountant role (migration 20261202100000_accountant_role)', () => {
  const created: string[] = [];
  afterAll(async () => {
    await prisma.userBranchAccess.deleteMany({ where: { userId: { in: created } } });
    await prisma.user.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  });

  it('stores the role, grants the sole branch like an employee, and scopes branches like an employee', async () => {
    const branchId = await branchFixture(prisma);
    const user = await UsersService.createUser({ username: `accountant-${randomUUID()}`, passwordString: 'Accountant-pass-1', fullName: 'Test Accountant', role: 'ACCOUNTANT' });
    created.push(user.id);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).role).toBe(Role.ACCOUNTANT);
    expect(await prisma.userBranchAccess.findMany({ where: { userId: user.id }, select: { branchId: true } })).toEqual([{ branchId }]);
    const accessible = await BranchesService.accessibleBranches({ userId: user.id, role: Role.ACCOUNTANT });
    expect(accessible.map((branch) => branch.id)).toEqual([branchId]);
  }, 30_000);

  it('demoting an admin to accountant grants the sole branch', async () => {
    await branchFixture(prisma);
    const admin = await UsersService.createUser({ username: `demote-${randomUUID()}`, passwordString: 'Admin-pass-1', fullName: 'Demoted Admin', role: 'ADMIN' });
    created.push(admin.id);
    expect(await prisma.userBranchAccess.count({ where: { userId: admin.id } })).toBe(0);
    await UsersService.updateUser(admin.id, { role: 'ACCOUNTANT' }, created[0]);
    expect(await prisma.userBranchAccess.count({ where: { userId: admin.id } })).toBe(1);
  }, 30_000);
});

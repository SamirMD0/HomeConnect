import bcrypt from 'bcrypt';
import { Role } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { repository, userFindUnique, productFindUnique, verificationLogCreate } = vi.hoisted(() => ({
  repository: {
    findProductsForOnboarding: vi.fn(),
    findOpeningBalances: vi.fn(),
  },
  userFindUnique: vi.fn(), productFindUnique: vi.fn(),
  verificationLogCreate: vi.fn(),
}));

vi.mock('bcrypt', () => ({ default: { compare: vi.fn() } }));
vi.mock('../../lib/prisma', () => ({
  prisma: {
    user: { findUnique: userFindUnique },
    branch: { findUnique: vi.fn().mockResolvedValue({ isActive: true }) },
    userBranchAccess: { findUnique: vi.fn().mockResolvedValue({}) },
    product: { findUnique: productFindUnique },
    adminVerificationLog: { create: verificationLogCreate },
  },
}));
vi.mock('./inventory.repository', () => ({ InventoryRepository: repository }));
// Execute the write callback and retain the verification-related Prisma shape so
// the test catches any accidental return of password verification to this path.
vi.mock('../financial/infrastructure/transaction', () => ({
  runFinancialTransaction: vi.fn((operation: (tx: unknown) => unknown) => operation({
    user: { findUnique: userFindUnique },
    branch: { findUnique: vi.fn().mockResolvedValue({ isActive: true }) },
    userBranchAccess: { findUnique: vi.fn().mockResolvedValue({}) },
    product: { findUnique: productFindUnique },
    adminVerificationLog: { create: verificationLogCreate },
  })),
}));

import { InventoryService } from './inventory.service';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const productId = '11111111-1111-4111-8111-111111111111';
const context = { branchScope: { mode: 'single' as const, branchIds: ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'] } };
const input = {
  dryRun: false,
  items: [{ productId, openingCount: 0 }],
};

describe('batch onboarding authorization without password verification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    productFindUnique.mockResolvedValue(null);
    userFindUnique.mockResolvedValue({ password: 'hash', role: Role.ADMIN, deletedAt: null, isActive: true });
    verificationLogCreate.mockResolvedValue({});
    repository.findProductsForOnboarding.mockResolvedValue([]);
    repository.findOpeningBalances.mockResolvedValue([]);
  });

  it('rechecks current admin status and logs success without checking a password', async () => {
    await expect(InventoryService.batchVerifyOpeningCount(input, { userId, role: Role.ADMIN }, context))
      .resolves.toMatchObject({ dryRun: false });

    expect(productFindUnique).toHaveBeenCalledTimes(1);
    expect(userFindUnique).toHaveBeenCalled();
    expect(bcrypt.compare).not.toHaveBeenCalled();
    expect(verificationLogCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ outcome: 'SUCCESS', action: 'BATCH_OPEN_BRANCH_STOCK' }) }));
  });

  it('classifies a dry run without a password and without touching the lockout', async () => {
    await InventoryService.batchVerifyOpeningCount(
      { dryRun: true, items: [{ productId, openingCount: 0 }] },
      { userId, role: Role.ADMIN }, context
    );

    // The classification ran…
    expect(productFindUnique).toHaveBeenCalledTimes(1);
    // …and no password was ever verified, so nothing was spent against the lockout.
    expect(bcrypt.compare).not.toHaveBeenCalled();
    expect(verificationLogCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ outcome: 'SUCCESS', action: 'BATCH_OPEN_BRANCH_STOCK' }) }));
  });

  it('still refuses a dry run from a non-admin', async () => {
    userFindUnique.mockResolvedValue({ role: Role.EMPLOYEE, deletedAt: null, isActive: true });
    await expect(InventoryService.batchVerifyOpeningCount(
      { dryRun: true, items: [{ productId, openingCount: 0 }] },
      { userId, role: Role.EMPLOYEE }, context
    )).rejects.toMatchObject({ statusCode: 403 });
  });
});

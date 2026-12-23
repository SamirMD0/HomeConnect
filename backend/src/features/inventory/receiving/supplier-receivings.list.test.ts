import { beforeEach, describe, expect, it, vi } from 'vitest';

const { findMany, count } = vi.hoisted(() => ({ findMany: vi.fn(), count: vi.fn() }));
vi.mock('../../../lib/prisma', () => ({ prisma: { supplierReceiving: { findMany, count } } }));

import { SupplierReceivingsRepository } from './supplier-receivings.repository';
import { supplierReceivingListSchema } from './supplier-receivings.validator';

const branchId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const scope = { mode: 'single' as const, branchIds: [branchId] };
const supplierId = '11111111-1111-4111-8111-111111111111';
const whereFor = async (query: Record<string, string>) => {
  await SupplierReceivingsRepository.list(supplierReceivingListSchema.parse(query), scope);
  const where = findMany.mock.calls.at(-1)![0].where;
  // The rows and the total must answer the same question.
  expect(count.mock.calls.at(-1)![0].where).toEqual(where);
  return where;
};

describe('receiving list status filter', () => {
  beforeEach(() => {
    findMany.mockReset().mockResolvedValue([]);
    count.mockReset().mockResolvedValue(0);
  });

  it('asks exactly what it asked before when no status is given', async () => {
    expect(await whereFor({})).toEqual({ branchId: { in: [branchId] } });
    expect(await whereFor({ supplierId, referenceNumber: 'INV' })).toEqual({
      branchId: { in: [branchId] }, supplierId, referenceNumber: { contains: 'INV', mode: 'insensitive' },
    });
    expect(supplierReceivingListSchema.parse({})).toEqual({ page: 1, pageSize: 25 });
  });

  it.each(['POSTED', 'VOIDED'])('narrows to %s inside the same branch scope', async (status) => {
    expect(await whereFor({ status, supplierId })).toEqual({ branchId: { in: [branchId] }, supplierId, status });
  });

  it('refuses a status that does not exist', () => {
    expect(supplierReceivingListSchema.safeParse({ status: 'DELETED' }).success).toBe(false);
  });
});

import { assertPhase2aDatabase, retirePhase2aBranches } from '../../../test/phase2a-database';
import { PrismaClient, type Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BranchStockService } from '../../inventory/branch-stock.service';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
const database = process.env.RUN_BRANCH_STOCK_DB_TESTS === '1' ? describe : describe.skip;
const db = new PrismaClient(); afterAll(async () => { try { await retirePhase2aBranches(db, [userId]); } finally { await db.$disconnect(); } });
const userId = randomUUID(), branchId = randomUUID(), destination = randomUUID(), productId = randomUUID();
database('branch stock invariants catch planted bad data', () => {
  beforeAll(async () => {
    assertPhase2aDatabase();
    await db.user.create({ data: { id: userId, username: userId, password: 'unused', fullName: 'Invariant admin', role: 'ADMIN' } });
    await db.branch.createMany({ data: [branchId,destination].map((id) => ({ id, code: id, name: id, createdById: userId })) });
    await db.product.create({ data: { id: productId, sku: productId, name: 'Made-up invariant product', model: 'P2A', trackStock: true, createdById: userId } });
    await runFinancialTransaction((tx) => BranchStockService.open(tx, { productId, branchId, quantity: 3, userId, reason: 'Opening' }));
  }, 30_000);
  async function checks(client: PrismaClient | Prisma.TransactionClient = db) {
    return (await import('./branch-stock-invariants.js')).branchStockChecks(client, undefined, [productId]);
  }
  it('passes good stock, detects a bad branch balance, and leaves the fixture unchanged', async () => {
    expect((await checks()).every((check) => check.count === 0)).toBe(true);
    const rollback = new Error('rollback');
    await expect(db.$transaction(async (tx) => {
      await tx.productBranchStock.update({ where: { productId_branchId: { productId, branchId } }, data: { quantity: 4 } });
      const result = await checks(tx);
      expect(result.find((check) => check.key === 'STOCK_EQUALS_BRANCHES')?.count).toBe(1);
      expect(result.find((check) => check.key === 'BRANCH_STOCK_EQUALS_MOVEMENTS')?.count).toBe(1);
      throw rollback;
    })).rejects.toBe(rollback);
  });
  it('detects an unassigned balance that is not backed by new null-branch movements', async () => {
    const rollback = new Error('rollback');
    await expect(db.$transaction(async (tx) => {
      await tx.product.update({ where: { id: productId }, data: { unassignedQuantity: 1 } });
      const result = await checks(tx);
      expect(result.find((check) => check.key === 'UNASSIGNED_STOCK_EQUALS_MOVEMENTS')?.count).toBe(1);
      expect(result.find((check) => check.key === 'UNASSIGNED_STOCK_REMAINS')?.count).toBe(1);
      throw rollback;
    })).rejects.toBe(rollback);
  });
  it('detects a sent transfer with no out movement and an unsupported in-transit balance', async () => {
    const rollback = new Error('rollback');
    await expect(db.$transaction(async (tx) => {
      const id = randomUUID();
      await tx.stockTransfer.create({ data: { id, number: id, idempotencyKey: id, requestFingerprint: id, fromBranchId: branchId, toBranchId: destination, createdById: userId, status: 'SENT', sentAt: new Date(), sentById: userId, items: { create: { productId, quantity: 1 } } } });
      const result = await checks(tx);
      expect(result.find((check) => check.key === 'TRANSFER_HAS_MOVEMENTS')?.count).toBe(1);
      expect(result.find((check) => check.key === 'IN_TRANSIT_EQUALS_MOVEMENTS')?.count).toBe(1);
      throw rollback;
    })).rejects.toBe(rollback);
  });

  it('values the selected branch and unassigned at the shared average, without revaluing from last price', async () => {
    await runFinancialTransaction(async tx => {
      await BranchStockService.change(tx, {productId, branchId, quantityChange: -3, valuation: {kind: 'AVERAGE'}, movementType: 'MANUAL_REMOVE', userId, reason: 'Replace provisional fixture stock'});
      await BranchStockService.change(tx, {productId, branchId, quantityChange: 3, valuation: {kind: 'PURCHASE', costUsd: '6'}, movementType: 'PURCHASE_RECEIPT', userId, reason: 'Known-price fixture receipt'});
    });
    await db.product.update({ where: { id: productId }, data: { costPrice: '99.00', price: '4.00', lowStockThreshold: 4 } });
    await runFinancialTransaction((tx) => BranchStockService.change(tx, { productId, branchId: null, quantityChange: 2, movementType: 'UNASSIGNED_ADD', userId, reason: 'Old restore' }));
    const { loadErpReport } = await import('../../reports/rows/erp-reports.js');
    const { resolveReportsPeriod } = await import('../../reports/shared/reports-period.js');
    const period = resolveReportsPeriod({ period: 'thisMonth' });
    const selected = await loadErpReport('inventory-valuation', period, { mode: 'single', branchIds: [branchId] });
    const row = selected.rows.find((row: any) => row.productId === productId) as any;
    expect(row.onHand).toBe(3); expect(row.stockValue).toBe('6.00');
    const all = await loadErpReport('inventory-valuation', period, { mode: 'all', branchIds: [branchId, destination], includeUnassigned: true });
    const rows = all.rows.filter((row: any) => row.productId === productId) as any[];
    expect(rows.map(row => row.onHand).sort()).toEqual([2,3]);
    expect(rows.find(row => row.location === 'UNASSIGNED')?.onHand).toBe(2);
    expect(rows.find(row => row.location === 'UNASSIGNED')?.stockValue).toBe('4.00');
    expect((await db.product.findUniqueOrThrow({where: {id: productId}})).inventoryValueUsd.toFixed(6)).toBe('10.000000');
    expect((await checks()).filter(check => check.kind === 'INVARIANT').every(check => check.count === 0)).toBe(true);
  });
  it('detects a received document whose positive receipt has no matching in movement', async () => {
    const rollback = new Error('rollback');
    await expect(db.$transaction(async tx => {
      const id = randomUUID();
      const out = await BranchStockService.change(tx, { productId, branchId, quantityChange: -1, movementType: 'TRANSFER_OUT', userId, reason: 'Planted document', referenceType: 'STOCK_TRANSFER_LINE', referenceId: id });
      await tx.stockTransfer.create({ data: { number: id, idempotencyKey: id, requestFingerprint: id, fromBranchId: branchId, toBranchId: destination, createdById: userId, status: 'RECEIVED', sentAt: new Date(), sentById: userId, receivedAt: new Date(), receivedById: userId, receiveFingerprint: id, items: { create: { id, productId, quantity: 1, receivedQuantity: 1, shortQuantity: 0, outMovementId: out.movement!.id } } } });
      const result = await checks(tx);
      expect(result.find(check => check.key === 'TRANSFER_HAS_MOVEMENTS')?.count).toBe(1);
      expect(result.find(check => check.key === 'IN_TRANSIT_EQUALS_MOVEMENTS')?.count).toBe(1);
      throw rollback;
    })).rejects.toBe(rollback);
  });

});

import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../../app';
import { prisma } from '../../../lib/prisma';
import { isIsolatedTestDatabase } from '../../../test/database';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { InventoryService } from '../../inventory/inventory.service';
import { BranchStockService } from '../../inventory/branch-stock.service';
import { ALL_PRODUCT_IMPORT_BRANDS } from './product-catalog-defaults';
import { ProductImportService } from './product-import.service';

const enabled = process.env.RUN_INVENTORY_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL);
const marker = randomUUID().slice(0, 8).toUpperCase();
const adminId = randomUUID();
const branchId = randomUUID();
const user = { userId: adminId, role: 'ADMIN' };
const context = { requestId: null, ipAddress: '127.0.0.1', branchScope: { mode: 'single' as const, branchIds: [branchId] } };
const sourceSystem = `smart-import-${marker.toLowerCase()}`;
const code = (value: string) => `${value}-${marker}`;

const header = 'family,sub_family,category,product_name,sku,quantity,brand,key_features,power_w,capacity_l,laundry_capacity_kg,screen_size_inches,panel_technology,resolution,refresh_rate_hz,color,review_status,review_notes,original_family,original_description,source_row';
const file = (quantities: [number, number, number], blenderName = 'Marzotti Blender 350W 1.8L Black') => [
  header,
  `Small Appliances,Food Preparation,Blenders,${blenderName} - ${code('MZBL2C')},${code('MZBL2C')},${quantities[0]},Marzotti,350W; Black,350,1.8,,,,,,Black,Source only,,SMALL,X,1`,
  `Home Appliances,Heating & Cooling,Split Air Conditioners,Midea Split AC 18000 BTU - ${code('AC18')},${code('AC18')},${quantities[1]},Midea,,,,,,,,,,Needs review,Wattage not provided,HOME,Y,2`,
  `Home Appliances,Refrigeration,Refrigerators,Haier Refrigerator - ${code('HRF')},${code('HRF')},${quantities[2]},Haier,,,,,,,,,,Source only,,HOME,Z,3`,
].join('\n');

type Preview = Awaited<ReturnType<typeof ProductImportService.getDraft>>;
async function draft(csvText: string): Promise<Preview> {
  const created = await ProductImportService.createDraft({ fileName: 'organized.csv', csvText, sourceSystem, brand: ALL_PRODUCT_IMPORT_BRANDS }, user);
  return ProductImportService.updateDraft(created.id, { categoryMappings: Object.fromEntries(created.categoryGroups.map((group) => [group.key, null])) }, user);
}
function suggested(preview: Preview, selected = branchId) {
  return preview.rows.flatMap(row => {
    const decision = row.suggestedDecision;
    if (!decision) return [];
    const match = row.matches.find(m => m.id === decision.targetProductId);
    const stock = match?.branchStock.find(item => item.branchId === selected);
    return [{ rowNumber: row.rowNumber, ...decision, ...(match && { expectedStock: {
      branchId: selected, quantity: stock?.quantity ?? 0, counted: !!stock?.counted, unassignedQuantity: match.unassignedQuantity,
    } }) }];
  });
}
const productsOf = () => prisma.productExternalIdentifier.findMany({ where: { sourceSystem }, select: { productId: true, normalizedCode: true } });
const branchQuantity = async (externalCode: string) => {
  const identifier = await prisma.productExternalIdentifier.findFirstOrThrow({ where: { sourceSystem, externalCode } });
  return (await prisma.productBranchStock.findUniqueOrThrow({ where: { productId_branchId: { productId: identifier.productId, branchId } } })).quantity;
};

(enabled ? describe : describe.skip)('smart product CSV import, on an isolated database', () => {
  beforeAll(async () => {
    await prisma.user.create({ data: { id: adminId, username: `smart-import-${marker}`, fullName: 'Smart import admin', password: 'unused', role: 'ADMIN' } });
    await prisma.branch.create({ data: { id: branchId, code: `SI-${marker}`, name: `Smart import ${marker}`, createdById: adminId } });
  }, 30_000);
  afterAll(async () => {
    // Older suites require a single active fixture branch.
    await prisma.branch.updateMany({ where: { id: branchId }, data: { isActive: false } });
  });

  it('previews the organized file, imports rows without cost, and turns a negative quantity into Missing (M9)', async () => {
    const preview = await draft(file([2, 3, -1]));
    expect(preview.layout).toBe('ORGANIZED');
    expect(preview.counts).toMatchObject({ total: 3, invalid: 0, costMissing: 3, needsReview: 1, missing: 1, missingUnits: 1 });
    const short = preview.rows.find((row) => row.externalCode === code('HRF'))!;
    expect(short).toMatchObject({ quantity: 0, missingQuantity: 1, quantityFixable: false });
    expect(short.status).not.toBe('INVALID');

    const result = await ProductImportService.commit(preview.id, { decisions: suggested(preview) }, user, context);
    expect(result).toMatchObject({ summary: { created: 3, openingCounts: 3, costMissing: 3, missingEntries: 1, missingUnits: 1 } });

    expect(await branchQuantity(code('MZBL2C'))).toBe(2);
    expect(await branchQuantity(code('HRF'))).toBe(0);
    const fridge = await prisma.productExternalIdentifier.findFirstOrThrow({ where: { sourceSystem, externalCode: code('HRF') } });
    const missing = await prisma.stockException.findMany({ where: { productId: fridge.productId } });
    expect(missing).toEqual([expect.objectContaining({ kind: 'MISSING', status: 'OPEN', branchId, quantity: 1, heldQuantity: 0, source: 'IMPORT', importId: preview.id })]);
    const blender = await prisma.product.findFirstOrThrow({ where: { model: code('MZBL2C') } });
    expect(blender).toMatchObject({ brand: 'Marzotti', costPrice: null, costBasis: 'MISSING', specificationNotes: '350W; Black' });
    expect(blender.specifications).toEqual([{ label: 'Power', value: '350 W' }, { label: 'Capacity', value: '1.8 L' }, { label: 'Color', value: 'Black' }]);
  }, 60_000);

  it('importing the same file twice merges every row and never doubles stock', async () => {
    const before = await productsOf();
    const again = await draft(file([2, 3, -1]));
    expect(again.previousCommittedImport).not.toBeNull();
    expect(again.rows.map((row) => row.matchBucket)).toEqual(['SAME', 'SAME', 'SAME']);
    expect(again.rows.map((row) => row.suggestedDecision?.action)).toEqual(['MERGE', 'MERGE', 'MERGE']);
    const result = await ProductImportService.commit(again.id, { decisions: suggested(again) }, user, context);
    expect(result).toMatchObject({ summary: { created: 0, merged: 3, openingCounts: 0, missingEntries: 0 } });
    expect(await productsOf()).toEqual(before);
    expect(await branchQuantity(code('MZBL2C'))).toBe(2);
    expect(await branchQuantity(code('HRF'))).toBe(0);
    // Keeping the stock keeps the one Missing entry: no second one.
    const fridge = await prisma.productExternalIdentifier.findFirstOrThrow({ where: { sourceSystem, externalCode: code('HRF') } });
    expect(await prisma.stockException.count({ where: { productId: fridge.productId } })).toBe(1);
  }, 60_000);

  it('a changed file with the same codes merges instead of duplicating', async () => {
    const before = await productsOf();
    const changed = await draft(file([9, 9, 1], 'Marzotti 2-in-1 Blender 350W Stainless'));
    expect(changed.previousCommittedImport).toBeNull();
    expect(changed.rows.every((row) => row.suggestedDecision?.action === 'MERGE')).toBe(true);
    const result = await ProductImportService.commit(changed.id, { decisions: suggested(changed) }, user, context);
    expect(result).toMatchObject({ summary: { created: 0, merged: 3 } });
    expect(await productsOf()).toEqual(before);
    expect(await branchQuantity(code('MZBL2C'))).toBe(2);
  }, 60_000);

  it('a second branch gets its own units, adds up combined codes, and is opened only once', async () => {
    const second = randomUUID();
    await prisma.branch.create({ data: { id: second, code: `S2-${marker}`, name: `Second branch ${marker}`, createdById: adminId } });
    const there = { ...context, branchScope: { mode: 'single' as const, branchIds: [second] } };
    const juicer = (sku: string, quantity: number) => `Small Appliances,Beverage Preparation,Citrus Juicers,Queen Press 90W - ${sku},${sku},${quantity},Queen,,90,,,,,,,,Source only,,SMALL,J,9`;
    const pair = (a: number, b: number) => [header, juicer(code('QP-77'), a), juicer(code('QP77'), b)].join('\n');
    const first = await draft(pair(1, 1));
    await ProductImportService.commit(first.id, { decisions: suggested(first) }, user, context);

    const text = `${file([4, 5, -2])}\n${pair(2, 3).split('\n').slice(1).join('\n')}`;
    const preview = await draft(text);
    expect(preview.rows.every((row) => row.suggestedDecision?.inventoryAction === 'OPEN_BRANCH')).toBe(true);
    const result = await ProductImportService.commit(preview.id, { decisions: suggested(preview, second) }, user, there);
    expect(result).toMatchObject({ summary: { created: 0, merged: 5, openingCounts: 4, missingEntries: 1, missingUnits: 2, placed: 0 } });
    const unitsThere = async (externalCode: string) => {
      const identifier = await prisma.productExternalIdentifier.findFirstOrThrow({ where: { sourceSystem, externalCode } });
      return (await prisma.productBranchStock.findUniqueOrThrow({ where: { productId_branchId: { productId: identifier.productId, branchId: second } } })).quantity;
    };
    const expected = async () => [await unitsThere(code('MZBL2C')), await unitsThere(code('AC18')), await unitsThere(code('HRF')), await unitsThere(code('QP77'))];
    expect(await expected()).toEqual([4, 5, 0, 5]);
    expect(await branchQuantity(code('MZBL2C'))).toBe(2);

    const again = await draft(text);
    expect(await ProductImportService.commit(again.id, { decisions: suggested(again, second) }, user, there)).toMatchObject({ summary: { merged: 5, openingCounts: 0, missingEntries: 0 } });
    expect(await expected()).toEqual([4, 5, 0, 5]);

    const recount = await draft(pair(5, 6));
    const changes = suggested(recount, second).map(d => ({ ...d, inventoryAction: 'RECONCILE' as const }));
    const save = () => ProductImportService.commit(recount.id, { decisions: changes }, user, there);
    expect(await save()).toMatchObject({ summary: { reconciled: 1 } });
    await save();
    expect(await unitsThere(code('QP77'))).toBe(11);
    expect(await branchQuantity(code('QP77'))).toBe(2);

    const totals = await InventoryService.getBranchSummary({ mode: 'single', branchIds: [second] });
    expect(totals).toEqual([{ branchId: second, code: `S2-${marker}`, name: `Second branch ${marker}`, products: 3, units: 20 }]);
    await prisma.branch.update({ where: { id: second }, data: { isActive: false } });
  }, 90_000);

  it('counts the file into one warehouse, shows what it holds, and refuses when a move changed it since', async () => {
    const fourth = randomUUID();
    await prisma.branch.create({ data: { id: fourth, code: `S4-${marker}`, name: `Fourth branch ${marker}`, createdById: adminId } });
    const warehouse = await prisma.warehouse.create({ data: { branchId: fourth, name: 'Back store', createdById: adminId } });
    const fan = await prisma.product.create({ data: { sku: `WHI-${marker}`, model: code('WHI1'), name: 'Queen Warehouse Juicer', brand: 'Queen', trackStock: true, createdById: adminId } });
    const change = (quantity: number, warehouseId?: string) => runFinancialTransaction((tx) => BranchStockService.change(tx, { productId: fan.id, branchId: fourth, warehouseId, quantityChange: quantity, movementType: 'MANUAL_ADD', userId: adminId, reason: 'Test stock', valuation: { kind: 'AVERAGE' } }));
    await runFinancialTransaction((tx) => BranchStockService.open(tx, { productId: fan.id, branchId: fourth, quantity: 8, userId: adminId, reason: 'Opening' }));
    await change(2, warehouse.id);
    const preview = await draft(`${header}\nSmall Appliances,Beverage Preparation,Citrus Juicers,Queen Warehouse Juicer,${code('WHI1')},4,Queen,,,,,,,,,,Source only,,SMALL,J,9`);
    expect(preview.rows[0].matches[0].branchStock).toEqual([{ branchId: fourth, quantity: 10, counted: true, warehouses: [{ id: warehouse.id, quantity: 2 }] }]);
    const send = (warehouseQuantity: number) => request(app).post(`/api/v1/products/imports/${preview.id}/commit`)
      .set('Authorization', `Bearer ${jwt.sign({ userId: adminId, role: 'ADMIN' }, process.env.JWT_SECRET!)}`).set('X-Branch-Scope', fourth)
      .send({ warehouseId: warehouse.id, decisions: [{ rowNumber: 1, action: 'MERGE', targetProductId: fan.id, inventoryAction: 'RECONCILE', expectedStock: { branchId: fourth, quantity: 10, counted: true, unassignedQuantity: 0, warehouseQuantity } }] });
    const stale = await send(5);
    expect([stale.status, stale.body.error?.code]).toEqual([409, 'IMPORT_STOCK_CHANGED']);
    expect((await send(2)).status).toBe(200);
    expect((await prisma.productBranchStock.findUniqueOrThrow({ where: { productId_branchId: { productId: fan.id, branchId: fourth } } })).quantity).toBe(12);
    expect((await prisma.warehouseStock.findFirstOrThrow({ where: { productId: fan.id, warehouseId: warehouse.id } })).quantity).toBe(4);
    await prisma.branch.update({ where: { id: fourth }, data: { isActive: false } });
  }, 60_000);

  it('saves through the app route with the selected branch, and counts old unplaced stock there', async () => {
    const third = randomUUID();
    await prisma.branch.create({ data: { id: third, code: `S3-${marker}`, name: `Third branch ${marker}`, createdById: adminId } });
    const old = await prisma.product.create({ data: { sku: `OLD-${marker}`, model: code('OLD1'), name: 'Queen Old Juicer', brand: 'Queen', trackStock: true, createdById: adminId } });
    await runFinancialTransaction((tx) => BranchStockService.change(tx, { productId: old.id, branchId: null, quantityChange: 9, movementType: 'OPENING_BALANCE', userId: adminId, reason: 'Old stock', valuation: { kind: 'AVERAGE' } }));
    const preview = await draft(`${header}\nSmall Appliances,Beverage Preparation,Citrus Juicers,Queen Old Juicer,${code('OLD1')},4,Queen,,,,,,,,,,Source only,,SMALL,J,9`);
    expect(preview.rows[0].matches[0]).toMatchObject({ id: old.id, unassignedQuantity: 9, branchStock: [] });
    const send = (scope: string) => request(app).post(`/api/v1/products/imports/${preview.id}/commit`)
      .set('Authorization', `Bearer ${jwt.sign({ userId: adminId, role: 'ADMIN' }, process.env.JWT_SECRET!)}`).set('X-Branch-Scope', scope)
      .send({ decisions: [{ rowNumber: 1, action: 'MERGE', targetProductId: old.id, inventoryAction: 'RECONCILE', placeUnassignedIn: third, expectedStock: { branchId: third, quantity: 0, counted: false, unassignedQuantity: 9 } }] });
    expect((await send('all')).status).toBe(409);
    const saved = await send(third);
    expect(saved.body).toMatchObject({ success: true, data: { summary: { merged: 1, placed: 1 } } });
    expect(await prisma.product.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({ unassignedQuantity: 0, stockQuantity: 4 });
    expect((await prisma.productBranchStock.findUniqueOrThrow({ where: { productId_branchId: { productId: old.id, branchId: third } } })).quantity).toBe(4);

    const other = await prisma.product.create({ data: { sku: `OLD2-${marker}`, model: code('OLD2'), name: 'Queen Old Kettle', trackStock: true, createdById: adminId } });
    await runFinancialTransaction((tx) => BranchStockService.change(tx, { productId: other.id, branchId: null, quantityChange: 6, movementType: 'OPENING_BALANCE', userId: adminId, reason: 'Old stock', valuation: { kind: 'AVERAGE' } }));
    const placed = await request(app).post('/api/v1/inventory/unassigned/place-all')
      .set('Authorization', `Bearer ${jwt.sign({ userId: adminId, role: 'ADMIN' }, process.env.JWT_SECRET!)}`).set('X-Branch-Scope', third).send({ items: [{ productId: other.id, quantity: 6 }], idempotencyKey: `all-${marker}` });
    expect(placed.status).toBe(200);
    expect(placed.body.data.products).toBeGreaterThanOrEqual(1);
    expect(await prisma.product.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ unassignedQuantity: 0, stockQuantity: 6 });
    await prisma.branch.update({ where: { id: third }, data: { isActive: false } });
  }, 90_000);

  it('a merge leaves the category alone, blank or chosen, unless the admin ticks it', async () => {
    const family = await prisma.category.create({ data: { name: `Family ${marker}` } });
    const category = (name: string) => prisma.category.create({ data: { name: `${name} ${marker}`, parentId: family.id } });
    const [first, other] = [await category('First'), await category('Other')];
    const importInto = async (categoryId: string, tick = false) => {
      const preview = await draft(file([2, 3, -1]).replaceAll('Small Appliances', family.name));
      const mapped = await ProductImportService.updateDraft(preview.id, { categoryMappings: Object.fromEntries(preview.categoryGroups.map((group) => [group.key, group.sourceFamily === family.name ? categoryId : null])) }, user);
      const decisions = suggested(mapped).filter((decision) => decision.rowNumber === 1).map((decision) => ({ ...decision, ...(tick && { mergeFields: ['category' as const] }) }));
      for (const row of mapped.rows.slice(1)) decisions.push({ rowNumber: row.rowNumber, action: 'EXCLUDE' } as never);
      await ProductImportService.commit(preview.id, { decisions }, user, context);
    };
    const current = async () => (await prisma.product.findFirstOrThrow({ where: { model: code('MZBL2C') } })).categoryId;
    expect(await current()).toBeNull();
    await importInto(first.id);
    expect(await current()).toBeNull();
    await importInto(first.id, true);
    expect(await current()).toBe(first.id);
    await importInto(other.id);
    expect(await current()).toBe(first.id);
  }, 60_000);

  it('taking the file quantity again reports a shortage once', async () => {
    const sku = code('SHORT');
    const text = (quantity: number) => `${header}\nSmall Appliances,X,Y,Queen Kettle 900W - ${sku},${sku},${quantity},Queen,,,,,,,,,,Source only,,SMALL,K,1`;
    const recount = async (quantity: number) => {
      const preview = await draft(text(quantity));
      await ProductImportService.commit(preview.id, { decisions: suggested(preview).map((d) => ({ ...d, inventoryAction: 'RECONCILE' as const })) }, user, context);
    };
    const first = await draft(text(-2));
    await ProductImportService.commit(first.id, { decisions: [] }, user, context);
    const { productId } = await prisma.productExternalIdentifier.findFirstOrThrow({ where: { sourceSystem, externalCode: sku } });
    const missing = async () => (await prisma.stockException.findMany({ where: { productId }, orderBy: { quantity: 'desc' } })).map((row) => row.quantity);
    await recount(-2);
    expect(await missing()).toEqual([2]);
    await recount(-3);
    expect(await missing()).toEqual([2, 1]);
    await recount(6);
    expect(await branchQuantity(sku)).toBe(6);
  }, 60_000);

  it('rejects stale stock for every changed row before any merge', async () => {
    const preview = await draft(file([7,8,1]));
    const decisions = suggested(preview).map(d => ({ ...d, inventoryAction: 'RECONCILE' as const }));
    for (const d of decisions.slice(0,2)) {
      await runFinancialTransaction(tx => BranchStockService.change(tx, {
        productId: d.targetProductId!, branchId, quantityChange: 1, movementType: 'MANUAL_ADD',
        userId: adminId, reason: 'Concurrent count', valuation: { kind: 'AVERAGE' },
      }));
    }
    await expect(ProductImportService.commit(preview.id, { decisions }, user, context)).rejects.toMatchObject({
      statusCode: 409, details: { changedRows: [{ rowNumber: 1 }, { rowNumber: 2 }] },
    });
    expect(await branchQuantity(code('HRF'))).toBe(0);
    expect((await ProductImportService.getDraft(preview.id, user)).status).toBe('DRAFT');
  }, 60000);

  it('preserves one owner for two models and asks on a repeated file', async () => {
    const line = (name: string) => `Home,Kitchen,Tools,${name},${code('SHARED')},1,Demo,,,,,,,,,,Source only,,HOME,Z,3`;
    const csvText = [header, line('Oven'), line('Freezer')].join('\n');
    const preview = await draft(csvText);
    const rowEdits = [1,2].map(rowNumber => ({ rowNumber, name: 'Demo ' + rowNumber, model: code('MODEL' + rowNumber) }));
    await ProductImportService.updateDraft(preview.id, { rowEdits }, user);
    const result = await ProductImportService.commit(preview.id, {
      decisions: rowEdits.map(({ rowNumber }) => ({ rowNumber, action: 'CREATE' as const })),
    }, user, context);
    expect(result).toMatchObject({ summary: { created: 2 }, unlinked: [{ rowNumber: 2 }] });
    const owner = await prisma.productExternalIdentifier.findFirstOrThrow({ where: { sourceSystem, externalCode: code('SHARED') }, include: { product: true } });
    expect(owner.product.model).toBe(code('MODEL1'));
    const repeat = await draft(csvText);
    expect(repeat.rows.every(row => row.matches.length === 2 && !row.suggestedDecision)).toBe(true);
  }, 60000);

  it('refuses a second opening count in the same branch', async () => {
    const identifier = await prisma.productExternalIdentifier.findFirstOrThrow({ where: { sourceSystem, externalCode: code('AC18') } });
    await expect(runFinancialTransaction((tx) => BranchStockService.open(tx, { productId: identifier.productId, branchId, quantity: 5, userId: adminId, reason: 'Second opening' })))
      .rejects.toMatchObject({ code: 'BRANCH_ALREADY_OPENED' });
  }, 30_000);

  it('combines look-alike codes in one file, keeps both codes, and can exclude an invalid row', async () => {
    const juicer = (sku: string, quantity: number) => `Small Appliances,Beverage Preparation,Citrus Juicers,Master Chef Fruit Juicer 800W - ${sku},${sku},${quantity},Master Chef,,800,,,,,,,,Source only,,SMALL,J,9`;
    const text = [header, juicer(code('FJ306'), 2), juicer(code('FJ-306'), 3), juicer(code('BAD'), -1)].join('\n');
    const preview = await draft(text);
    expect(preview.rows.map((row) => row.suggestedDecision?.action)).toEqual(['CREATE', 'COMBINE', undefined]);
    const result = await ProductImportService.commit(preview.id, { decisions: [...suggested(preview), { rowNumber: 3, action: 'EXCLUDE' }] }, user, context);
    expect(result).toMatchObject({ summary: { created: 1, combined: 1, excluded: 1 } });
    const ids = await prisma.productExternalIdentifier.findMany({ where: { sourceSystem, externalCode: { in: [code('FJ306'), code('FJ-306')] } } });
    expect(new Set(ids.map((item) => item.productId)).size).toBe(1);
    expect(ids).toHaveLength(2);
    expect(await branchQuantity(code('FJ306'))).toBe(5);

    const again = await draft(text);
    expect(again.rows.slice(0, 2).map((row) => row.matchBucket)).toEqual(['SAME', 'SAME']);
  }, 60_000);

  it('nets combined rows: 5 + (-3) is 2 sellable and nothing missing; 2 + (-5) is 0 sellable and 3 missing (M9)', async () => {
    const kettle = (sku: string, quantity: number) => `Small Appliances,Beverage Preparation,Kettles,Master Chef Kettle 2200W - ${sku},${sku},${quantity},Master Chef,,2200,,,,,,,,Source only,,SMALL,K,9`;
    const text = [header, kettle(code('KT406'), 5), kettle(code('KT-406'), -3), kettle(code('KB507'), 2), kettle(code('KB-507'), -5)].join('\n');
    const preview = await draft(text);
    expect(preview.rows.map((row) => row.suggestedDecision?.action)).toEqual(['CREATE', 'COMBINE', 'CREATE', 'COMBINE']);
    const result = await ProductImportService.commit(preview.id, { decisions: suggested(preview) }, user, context);
    expect(result).toMatchObject({ summary: { created: 2, combined: 2, missingEntries: 1, missingUnits: 3 } });
    const missingOf = async (externalCode: string) => {
      const identifier = await prisma.productExternalIdentifier.findFirstOrThrow({ where: { sourceSystem, externalCode } });
      return prisma.stockException.findMany({ where: { productId: identifier.productId }, select: { kind: true, quantity: true, heldQuantity: true, branchId: true } });
    };
    expect(await branchQuantity(code('KT406'))).toBe(2);
    expect(await missingOf(code('KT406'))).toEqual([]);
    expect(await branchQuantity(code('KB507'))).toBe(0);
    expect(await missingOf(code('KB507'))).toEqual([{ kind: 'MISSING', quantity: 3, heldQuantity: 0, branchId }]);
  }, 60_000);
});

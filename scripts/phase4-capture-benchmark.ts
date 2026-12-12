/**
 * Phase 4 capture cost at shop-PC scale, on a disposable database only.
 *
 *   DATABASE_URL=.../homeconnect_perf_phase4 npx tsx scripts/phase4-capture-benchmark.ts
 *
 * Seeds made-up data once (20,000 products, 10,000 customers, 50,000 stock
 * movements, 15,000 debts and 15,000 payments) with user triggers off, as data
 * that existed before Phase 4 was installed. Then times each action three ways:
 *   baseline  – the same code with the 40 accounting capture triggers disabled
 *               (what an operation cost before Phase 4),
 *   capture   – triggers on, books not opened yet (the shop today),
 *   posting   – triggers on and a synthetic opening posted (books running).
 * Writes docs/reviews/phase4-review/capture-benchmark.json. No CSV, no real data.
 */
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';

const url = new URL(process.env.DATABASE_URL!);
if (url.hostname !== '127.0.0.1' || url.port !== '55432' || url.pathname !== '/homeconnect_perf_phase4') throw new Error('Only the disposable perf database is allowed');
const db = new PrismaClient();
const TABLES = 'cash_boxes treasury_vouchers treasury_entries treasury_daily_closes staff_shortages staff_shortage_write_offs expenses currency_exchanges cheques cheque_status_changes customer_advances customer_advance_applications customer_advance_refunds payments payment_allocations debts installment_plans installments prepaid_purchases customer_credits customer_credit_applications customers sales_orders sales_order_items sales_order_stock_fulfillments sales_returns sales_return_items sales_return_receivable_allocations supplier_transactions supplier_purchase_lines supplier_receivings supplier_receiving_items products stock_movements inventory_cost_adjustments stock_transfers stock_transfer_lines'.split(' ');

async function seed() {
  if (await db.product.count() >= 20000) return load();
  const admin = randomUUID(), a = randomUUID(), b = randomUUID();
  await db.$transaction(async tx => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
    await tx.$executeRawUnsafe(`INSERT INTO users (id, username, password, "fullName", role, "updatedAt") VALUES ('${admin}', 'bench-admin', 'unused benchmark account', 'Benchmark admin', 'ADMIN', now())`);
    await tx.$executeRawUnsafe(`INSERT INTO branches (id, code, name, "createdById", "updatedAt") VALUES ('${a}', 'BENCH_A', 'Bench A', '${admin}', now()), ('${b}', 'BENCH_B', 'Bench B', '${admin}', now())`);
    await tx.$executeRawUnsafe(`INSERT INTO products (id, sku, name, model, brand, "createdById", "updatedAt", "trackStock", "stockQuantity", price, "costPrice", "valuedQuantity", "inventoryValueUsd", "averageCostUsd", "costBasis", "costStartingValueUsd")
      SELECT gen_random_uuid(), 'BENCH-' || lpad(g::text, 5, '0'), 'Made-up appliance ' || g, 'Model ' || (g % 400), 'BenchBrand' || (g % 40), '${admin}', now(), true, 10, 100, 40, 10, 400, 40, 'ESTIMATED', 400 FROM generate_series(1, 20000) g`);
    await tx.$executeRawUnsafe(`INSERT INTO product_branch_stock ("productId", "branchId", quantity, "openedAt", "openedById") SELECT id, '${a}', 10, now(), '${admin}' FROM products WHERE sku LIKE 'BENCH-%'`);
    await tx.$executeRawUnsafe(`INSERT INTO stock_movements (id, "productId", "branchId", "movementType", "quantityChange", "quantityBefore", "quantityAfter", reason, "createdById")
      SELECT gen_random_uuid(), p.id, '${a}', 'OPENING_BALANCE', 10, 0, 10, 'Made-up opening', '${admin}' FROM products p WHERE sku LIKE 'BENCH-%'`);
    await tx.$executeRawUnsafe(`INSERT INTO stock_movements (id, "productId", "branchId", "movementType", "quantityChange", "quantityBefore", "quantityAfter", reason, "createdById")
      SELECT gen_random_uuid(), p.id, '${a}', CASE WHEN g = 1 THEN 'MANUAL_ADD' ELSE 'MANUAL_REMOVE' END::"StockMovementType", CASE WHEN g = 1 THEN 1 ELSE -1 END, CASE WHEN g = 1 THEN 10 ELSE 11 END, CASE WHEN g = 1 THEN 11 ELSE 10 END, 'Made-up history', '${admin}'
      FROM products p, generate_series(1, 2) g WHERE sku LIKE 'BENCH-%' AND p.sku <= 'BENCH-15000'`);
    await tx.$executeRawUnsafe(`INSERT INTO customers (id, name, phone, "updatedAt", "createdBy", "branchId") SELECT gen_random_uuid(), 'Made-up customer ' || g, 'bench-' || g, now(), '${admin}', '${a}' FROM generate_series(1, 10000) g`);
    await tx.$executeRawUnsafe(`INSERT INTO debts (id, "customerId", description, "originalAmount", "baseOriginalAmount", "dueDate", "createdById", "updatedAt", "branchId", "recognitionDate")
      SELECT gen_random_uuid(), c.id, 'Made-up obligation', 200, 200, current_date + 60, '${admin}', now(), '${a}', current_date - 30 FROM customers c, generate_series(1, 2) g WHERE c.phone LIKE 'bench-%' LIMIT 15000`);
    await tx.$executeRawUnsafe(`INSERT INTO payments (id, "totalAmount", "baseAmount", "paymentDate", "createdById", "branchId", "customerId")
      SELECT gen_random_uuid(), 50, 50, current_date - 10, '${admin}', '${a}', d."customerId" FROM debts d`);
    await tx.$executeRawUnsafe(`INSERT INTO payment_allocations (id, "paymentId", "debtId", amount, "paymentAmount")
      SELECT gen_random_uuid(), p.id, d.id, 50, 50 FROM (SELECT id, "customerId", row_number() OVER (PARTITION BY "customerId" ORDER BY id) n FROM payments) p
      JOIN (SELECT id, "customerId", row_number() OVER (PARTITION BY "customerId" ORDER BY id) n FROM debts) d ON d."customerId"=p."customerId" AND d.n=p.n`);
  }, { timeout: 600_000 });
  return load();
}
async function load() {
  const admin = (await db.user.findUniqueOrThrow({ where: { username: 'bench-admin' } })).id;
  const [a, b] = (await db.branch.findMany({ where: { code: { in: ['BENCH_A', 'BENCH_B'] } }, orderBy: { code: 'asc' } })).map(row => row.id);
  return { admin, a, b };
}
async function counts() {
  const [row] = await db.$queryRaw<Array<{ products: bigint; customers: bigint; movements: bigint; debts: bigint; payments: bigint; changes: bigint; size: bigint }>>`
    SELECT (SELECT count(*) FROM products) products, (SELECT count(*) FROM customers) customers, (SELECT count(*) FROM stock_movements) movements,
      (SELECT count(*) FROM debts) debts, (SELECT count(*) FROM payments) payments, (SELECT count(*) FROM accounting_source_changes) changes,
      pg_total_relation_size('accounting_source_changes') size`;
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)]));
}
async function triggers(on: boolean) {
  for (const table of TABLES) await db.$executeRawUnsafe(`ALTER TABLE "${table}" ${on ? 'ENABLE' : 'DISABLE'} TRIGGER "accounting_capture_${table}"`);
}

async function main() {
  const fx = await seed();
  const seeded = await counts();
  console.log('seeded', JSON.stringify(seeded));
  const { SalesOrdersService } = await import('../backend/src/features/sales/sales-orders/sales-orders.service');
  const { createSalesOrderSchema } = await import('../backend/src/features/sales/sales-orders/sales-orders.validator');
  const { DebtsService } = await import('../backend/src/features/financial/debts/debts.service');
  const { SupplierPurchasesService } = await import('../backend/src/features/suppliers/purchases/supplier-purchases.service');
  const { StockTransfersService } = await import('../backend/src/features/stock-transfers/stock-transfers.service');
  const { ProductsService } = await import('../backend/src/features/service/products/products.service');
  const { ProductImportService } = await import('../backend/src/features/service/products/product-import.service');
  const { runFinancialTransaction } = await import('../backend/src/features/financial/infrastructure/transaction');
  const { todayInBusinessTimezone } = await import('../backend/src/features/financial/domain/business-date');
  const admin = { userId: fx.admin, role: 'ADMIN' as const }, scope = { mode: 'single' as const, branchIds: [fx.a] }, today = todayInBusinessTimezone();
  const supplierId = (await db.supplier.findFirst({ where: { name: 'Made-up bench supplier' } }))?.id
    ?? (await db.supplier.create({ data: { branchId: fx.a, name: 'Made-up bench supplier', phone: 'bench-supplier', createdById: fx.admin } })).id;
  if (!await db.taxProfile.findFirst({ where: { isDefault: true, isActive: true } })) {
    const rate = await db.taxRate.create({ data: { code: 'BENCH_VAT', name: 'Bench no sales VAT', nameAr: 'ضريبة تجريبية', ratePercent: '0', effectiveFrom: new Date('2020-01-01'), createdById: fx.admin } });
    await db.taxProfile.create({ data: { code: 'BENCH_VAT', name: 'Bench VAT', nameAr: 'ضريبة تجريبية', taxRateId: rate.id, isDefault: true } });
  }
  let cursor = 0;
  const nextProducts = async (n: number) => {
    // Wraps around the 20,000 seeded products; a reused product simply has less stock.
    if (cursor + n > 20000) cursor = 0;
    const rows = await db.product.findMany({ where: { sku: { startsWith: 'BENCH-' } }, orderBy: { sku: 'asc' }, skip: cursor, take: n, select: { id: true } });
    cursor += n; return rows.map(row => row.id);
  };
  const debtIds = (await db.debt.findMany({ where: { description: 'Made-up obligation' }, select: { id: true }, take: 500 })).map(row => row.id);

  const actions: Record<string, () => Promise<unknown>> = {
    counterSale: async () => {
      const [productId] = await nextProducts(1);
      return SalesOrdersService.create(createSalesOrderSchema.parse({ idempotencyKey: randomUUID(), salesChannel: 'SHOP_DIRECT', orderDate: today, fulfillmentStatus: 'DELIVERED',
        currency: 'USD', exchangeRate: '1.000000', paidAmount: '100.00', overrideReason: 'Benchmark rate', items: [{ productId, quantity: 1, unitPrice: '100.00' }] }), admin, {}, scope);
    },
    payment: () => DebtsService.recordDebtPayment(debtIds.pop()!, { amount: '10', currency: 'USD', paymentDate: today, paymentMethod: 'CASH' } as never, admin as never, scope),
    supplierPurchase20Lines: async () => {
      const ids = await nextProducts(20);
      return SupplierPurchasesService.create(supplierId, { idempotencyKey: randomUUID(), transactionDate: today, description: 'Benchmark purchase', currency: 'USD', receiveStock: true,
        lines: ids.map(productId => ({ kind: 'EXISTING_PRODUCT' as const, productId, quantity: 2, unitPrice: '40', priceIncludesVat: false })) } as never, admin as never, {}, scope);
    },
    stockTransfer: async () => {
      const ids = await nextProducts(5);
      const created = await StockTransfersService.create({ fromBranchId: fx.a, toBranchId: fx.b, items: ids.map(productId => ({ productId, quantity: 2 })), idempotencyKey: randomUUID() }, admin, scope);
      const sent = await StockTransfersService.send(created.id, admin, scope);
      return StockTransfersService.receive(created.id, { items: sent.items.map((item: { id: string }) => ({ lineId: item.id, receivedQuantity: 2, shortQuantity: 0 })) } as never, admin, { mode: 'single', branchIds: [fx.b] });
    },
    brandCleanup500: async () => {
      // The app's largest bulk product write; its own limit is 500 products.
      // A brand untouched by earlier runs: exactly 'BenchBrandN' with its 500 products.
      const [{ brand: source }] = await db.$queryRaw<Array<{ brand: string }>>`SELECT brand FROM products WHERE brand ~ '^BenchBrand[0-9]+$' GROUP BY brand HAVING count(*) >= 500 ORDER BY brand LIMIT 1`;
      const ids = (await db.product.findMany({ where: { brand: source }, select: { id: true }, take: 501 })).map(row => row.id);
      await db.product.updateMany({ where: { id: { in: ids.slice(500) } }, data: { brand: `${source}-kept` } });
      return ProductsService.normalizeBrands({ sourceBrands: [source], targetBrand: `${source} Cleaned`, reason: 'Benchmark brand cleanup', dryRun: false } as never, admin as never, {} as never);
    },
    priceChange5000: async () => {
      // No 5,000-product price write exists (prices come from pricing presets at read
      // time); this is the worst case capture could face: one money transaction
      // rewriting 5,000 product prices.
      const ids = await nextProducts(5000);
      return runFinancialTransaction(tx => tx.product.updateMany({ where: { id: { in: ids } }, data: { price: { increment: 1 } } }), { timeoutMs: 300_000 });
    },
    productImport100: async () => {
      const tag = randomUUID().slice(0, 8);
      const csvText = Array.from({ length: 100 }, (_, i) => `Family:,BENCH,Code,Description,Qty,,,BI-${tag}-${i},Made-up imported ${i},3,0,0`).join('\n');
      const draft = await ProductImportService.createDraft({ fileName: 'made-up.txt', sourceSystem: `BENCH-${tag}`, brand: 'BenchImport', csvText } as never, admin as never);
      const mappings = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`row:${i + 1}`, null]));
      await ProductImportService.updateDraft(draft.id, { categoryMappings: mappings } as never, admin as never);
      return ProductImportService.commit(draft.id, { decisions: [] } as never, admin as never, { branchScope: scope } as never);
    },
  };

  const runs = Number(process.env.BENCH_RUNS ?? 3);
  const openingTimes: Record<string, number> = {};
  const results: Record<string, Record<string, { ms: number[]; median: number; changes: number; bytes: number }>> = {};
  const opening = async () => {
    // The real admin flow at shop scale: preview (20,000 products) then post.
    const { openingPreview, postOpening } = await import('../backend/src/features/accounting/opening.service');
    if ((await db.accountingSettings.findUniqueOrThrow({ where: { id: 1 } })).openingEntryId) return;
    await db.accountingSettings.update({ where: { id: 1 }, data: { homeBranchId: fx.a } });
    const live = (await runFinancialTransaction(tx => openingPreview(tx), { timeoutMs: 600_000 })).captureLiveDate;
    const next = new Date(`${live.slice(0, 7)}-01T00:00:00Z`); if (!live.endsWith('-01')) next.setUTCMonth(next.getUTCMonth() + 1);
    const startDate = next.toISOString().slice(0, 10);
    let begin = performance.now();
    const preview = await runFinancialTransaction(tx => openingPreview(tx, startDate), { timeoutMs: 600_000 });
    openingTimes.previewMs = Math.round(performance.now() - begin);
    if (preview.blockers.length) throw new Error(`Opening blocked: ${JSON.stringify(preview.blockers).slice(0, 800)}`);
    begin = performance.now();
    await runFinancialTransaction(tx => postOpening(tx, { startDate, hash: preview.hash, userId: fx.admin }), { timeoutMs: 600_000 });
    openingTimes.postMs = Math.round(performance.now() - begin);
    openingTimes.rows = preview.rows.length; openingTimes.startDate = startDate as never;
    console.log('opening', JSON.stringify(openingTimes));
  };
  const modes = (process.env.BENCH_MODES ?? 'baseline,capture,posting').split(',') as Array<'baseline' | 'capture' | 'posting'>;
  for (const mode of modes) {
    await triggers(mode !== 'baseline');
    if (mode === 'posting') await opening();
    results[mode] = {};
    const only = process.env.BENCH_ACTIONS?.split(',');
    for (const [name, work] of Object.entries(actions).filter(([name]) => !only || only.includes(name))) {
      const ms: number[] = []; let changes = 0, bytes = 0;
      for (let i = 0; i <= runs; i++) {
        const before = await counts();
        const start = performance.now();
        try { await work(); } catch (error) { console.error(mode, name, error instanceof Error ? error.message.slice(0, 300) : error, JSON.stringify((error as { details?: unknown }).details ?? null).slice(0, 1500)); throw error; }
        const elapsed = Math.round((performance.now() - start) * 10) / 10;
        const after = await counts();
        if (i > 0) { ms.push(elapsed); changes += after.changes - before.changes; bytes += after.size - before.size; } // run 0 warms caches
      }
      const median = [...ms].sort((x, y) => x - y)[Math.floor(ms.length / 2)];
      results[mode][name] = { ms, median, changes: Math.round(changes / runs), bytes: Math.round(bytes / runs) };
      console.log(mode, name, JSON.stringify(results[mode][name]));
    }
  }
  await triggers(true);
  const final = await counts();
  mkdirSync('docs/reviews/phase4-review', { recursive: true });
  writeFileSync(`docs/reviews/phase4-review/capture-benchmark${process.env.BENCH_MODES ? '-' + modes.join('-') : ''}${process.env.BENCH_ACTIONS ? '-single' : ''}.json`, JSON.stringify({ seeded, final, runsPerAction: runs, opening: openingTimes, results,
    addedMs: Object.fromEntries(Object.keys(actions).filter(name => results.baseline?.[name]).map(name => [name, Object.fromEntries((['capture', 'posting'] as const).filter(mode => results[mode]?.[name] && results.baseline).map(mode => [mode, Math.round((results[mode][name].median - results.baseline[name].median) * 10) / 10]))])) }, null, 2) + '\n');
}
main().catch(error => { console.error('Benchmark failed:', error instanceof Error ? error.message.replace(/postgres(ql)?:\/\/\S+/g, '[db]') : 'unknown'); process.exitCode = 1; })
  .finally(async () => { await db.$disconnect(); const { prisma } = await import('../backend/src/lib/prisma'); await prisma.$disconnect(); });

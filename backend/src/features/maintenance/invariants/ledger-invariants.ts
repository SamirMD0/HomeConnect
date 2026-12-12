import { Prisma, PrismaClient } from '@prisma/client';
import { prisma as defaultClient } from '../../../lib/prisma';
import { getBusinessTimezone } from '../../financial/domain/business-date';
import { InventoryService } from '../../inventory/inventory.service';
import { ReportRowsService } from '../../reports/rows/report-rows.service';
import { branchStockChecks, type BranchStockCheckKey } from './branch-stock-invariants';
import { inventoryCostChecks, type InventoryCostCheckKey } from './inventory-cost-invariants';
import { treasuryChecks, type TreasuryCheckKey } from './treasury-invariants';
import { treasuryExtrasChecks, type TreasuryExtrasCheckKey } from './treasury-extras-invariants';
export { inventoryCostChecks } from './inventory-cost-invariants';

/**
 * Ledger invariants: facts that must always hold between the documents and
 * their running totals. Each check is read-only SQL. A failing check names the
 * rows so an admin can find and correct them; nothing here repairs data.
 *
 * Kinds:
 *  - INVARIANT: any row is a defect.
 *  - EXCEPTION_LIST: rows are allowed but must be looked at (for example a
 *    delivered sale whose stock was never deducted).
 */
export type InvariantKey =
  | BranchStockCheckKey
  | InventoryCostCheckKey
  | TreasuryCheckKey
  | TreasuryExtrasCheckKey
  | 'STOCK_EQUALS_MOVEMENTS'
  | 'CUSTOMER_BALANCE_EQUALS_DOCUMENTS'
  | 'CANCELLED_ORDER_HAS_CANCELLED_AT'
  | 'OPEN_REMAINDER_HAS_SETTLEMENT'
  | 'ONE_ACTIVE_RECEIVABLE_PER_ORDER'
  | 'STORE_CREDIT_APPLIED_WITHIN_ISSUED'
  | 'DELIVERED_TRACKED_LINES_DEDUCTED';

export interface InvariantCheck {
  key: InvariantKey;
  kind: 'INVARIANT' | 'EXCEPTION_LIST';
  description: string;
  status: 'OK' | 'FAILED' | 'HAS_EXCEPTIONS';
  count: number;
  rows: Array<Record<string, unknown>>;
}

export interface LedgerInvariantReport {
  available: true;
  checkedAt: string;
  failed: number;
  exceptions: number;
  checks: InvariantCheck[];
}

export type MaintenanceLedgerInvariants = LedgerInvariantReport | { available: false; checkedAt: string; message: string };

const ROW_LIMIT = 50;

type Client = PrismaClient | Prisma.TransactionClient;

export class LedgerInvariantsService {
  static async getReport(client: Client = defaultClient): Promise<LedgerInvariantReport> {
    const checks: InvariantCheck[] = [
      await stockEqualsMovements(),
      ...await branchStockChecks(client),
      ...await inventoryCostChecks(client),
      ...await treasuryChecks(client),
      ...await treasuryExtrasChecks(client),
      await customerBalanceEqualsDocuments(client),
      await cancelledOrdersHaveCancelledAt(client),
      await openRemaindersHaveSettlement(client),
      await oneActiveReceivablePerOrder(client),
      await storeCreditAppliedWithinIssued(client),
      await deliveredTrackedLinesDeducted(client),
    ];
    return {
      available: true,
      checkedAt: new Date().toISOString(),
      failed: checks.filter((check) => check.status === 'FAILED').length,
      exceptions: checks.filter((check) => check.status === 'HAS_EXCEPTIONS').length,
      checks,
    };
  }

  static async getMaintenanceReport(): Promise<MaintenanceLedgerInvariants> {
    try {
      return await this.getReport();
    } catch {
      return {
        available: false,
        checkedAt: new Date().toISOString(),
        message: 'Ledger checks are unavailable until the database update has been applied.',
      };
    }
  }
}

function check(
  key: InvariantKey,
  kind: InvariantCheck['kind'],
  description: string,
  rows: Array<Record<string, unknown>>
): InvariantCheck {
  const failing = rows.length > 0;
  return {
    key,
    kind,
    description,
    status: !failing ? 'OK' : kind === 'INVARIANT' ? 'FAILED' : 'HAS_EXCEPTIONS',
    count: rows.length,
    rows: rows.slice(0, ROW_LIMIT).map(plain),
  };
}

/** BigInt and Decimal from raw SQL do not survive JSON; make every value plain. */
function plain(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [
    key,
    typeof value === 'bigint' ? Number(value)
      : value instanceof Prisma.Decimal ? value.toFixed(2)
        : value instanceof Date ? value.toISOString()
          : value,
  ]));
}

async function stockEqualsMovements(): Promise<InvariantCheck> {
  const integrity = await InventoryService.getStockIntegrity();
  const rows = integrity.items
    .filter((item) => item.status === 'MISMATCH')
    .map((item) => ({ productId: item.productId, sku: item.sku, name: item.name, stockQuantity: item.stockQuantity, movementSum: item.ledgerSum }));
  return check('STOCK_EQUALS_MOVEMENTS', 'INVARIANT', 'Product stock equals the sum of its stock movements', rows);
}

async function customerBalanceEqualsDocuments(client: Client): Promise<InvariantCheck> {
  const branches = await client.branch.findMany({ select: { id: true } });
  const report = await ReportRowsService.get(
    'customers-financial-integrity',
    { period: 'thisMonth' },
    undefined,
    { mode: 'all', branchIds: branches.map((branch) => branch.id) }
  );
  const rows = (report.data.rows as Array<Record<string, unknown>>)
    .filter((row) => row.status !== 'OK')
    .map((row) => ({
      customer: row.customer,
      reportedOutstanding: row.reportedOutstanding,
      independentOutstanding: row.independentOutstanding,
      difference: row.difference,
      issues: row.issues,
    }));
  return check(
    'CUSTOMER_BALANCE_EQUALS_DOCUMENTS',
    'INVARIANT',
    'Customer balance equals debts minus active payments, return relief and store-credit applications',
    rows
  );
}

async function cancelledOrdersHaveCancelledAt(client: Client): Promise<InvariantCheck> {
  const rows = await client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
    SELECT o."id" AS "orderId", o."orderNumber", o."updatedAt"
    FROM "sales_orders" o
    WHERE o."fulfillmentStatus" = 'CANCELLED' AND o."cancelledAt" IS NULL
    ORDER BY o."orderNumber"
  `);
  return check('CANCELLED_ORDER_HAS_CANCELLED_AT', 'INVARIANT', 'Every cancelled sale records when and by whom it was cancelled', rows);
}

async function openRemaindersHaveSettlement(client: Client): Promise<InvariantCheck> {
  const rows = await client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
    SELECT o."id" AS "orderId", o."orderNumber", o."fulfillmentStatus"::text AS "status",
           o."remainingAmount", o."currency"::text AS "currency", o."settlement"::text AS "settlement"
    FROM "sales_orders" o
    WHERE o."fulfillmentStatus" NOT IN ('DRAFT', 'CANCELLED')
      AND o."remainingAmount" > 0
      AND o."debtId" IS NULL
      AND o."installmentPlanId" IS NULL
    ORDER BY o."orderNumber"
  `);
  return check('OPEN_REMAINDER_HAS_SETTLEMENT', 'INVARIANT', 'A non-draft sale with an unpaid remainder has a debt or an installment plan', rows);
}

/**
 * The order holds at most one link, and nothing else may bill it. A live debt
 * or plan created for a sale (sourceSalesOrderId) that its order no longer
 * links to is the trace an unlink-then-relink leaves behind (finding #3).
 * Rows from before the reference existed fall back to the description.
 */
async function oneActiveReceivablePerOrder(client: Client): Promise<InvariantCheck> {
  const rows = await client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
    SELECT 'BOTH_DEBT_AND_PLAN' AS "issue", o."orderNumber", o."id" AS "orderId", o."debtId" AS "recordId", 'LINK' AS "matchedBy", o."customerId"
    FROM "sales_orders" o
    WHERE o."debtId" IS NOT NULL AND o."installmentPlanId" IS NOT NULL
    UNION ALL
    SELECT 'UNLINKED_SALES_DEBT', o."orderNumber", o."id", d."id", 'REFERENCE', d."customerId"
    FROM "debts" d
    JOIN "sales_orders" o ON o."id" = d."sourceSalesOrderId"
    WHERE d."status" <> 'CANCELLED' AND (o."debtId" IS DISTINCT FROM d."id")
    UNION ALL
    SELECT 'UNLINKED_SALES_PLAN', o."orderNumber", o."id", p."id", 'REFERENCE', p."customerId"
    FROM "installment_plans" p
    JOIN "sales_orders" o ON o."id" = p."sourceSalesOrderId"
    WHERE p."status" <> 'CANCELLED' AND (o."installmentPlanId" IS DISTINCT FROM p."id")
    UNION ALL
    SELECT 'UNLINKED_SALES_DEBT', NULL, NULL, d."id", 'DESCRIPTION_FALLBACK', d."customerId"
    FROM "debts" d
    WHERE d."sourceSalesOrderId" IS NULL
      AND d."status" <> 'CANCELLED' AND d."kind" = 'STANDARD'
      AND d."sourceCustomerImportId" IS NULL
      AND d."description" LIKE 'Sales order %'
      AND NOT EXISTS (SELECT 1 FROM "sales_orders" o WHERE o."debtId" = d."id")
      AND NOT EXISTS (SELECT 1 FROM "prepaid_purchases" pp WHERE pp."remainderDebtId" = d."id")
    UNION ALL
    SELECT 'UNLINKED_SALES_PLAN', NULL, NULL, p."id", 'DESCRIPTION_FALLBACK', p."customerId"
    FROM "installment_plans" p
    WHERE p."sourceSalesOrderId" IS NULL
      AND p."status" <> 'CANCELLED'
      AND p."description" LIKE 'Sales order %'
      AND NOT EXISTS (SELECT 1 FROM "sales_orders" o WHERE o."installmentPlanId" = p."id")
      AND NOT EXISTS (SELECT 1 FROM "prepaid_purchases" pp WHERE pp."remainderInstallmentPlanId" = p."id")
  `);
  return check('ONE_ACTIVE_RECEIVABLE_PER_ORDER', 'INVARIANT', 'Each sale is billed by at most one live debt or installment plan', rows);
}

async function storeCreditAppliedWithinIssued(client: Client): Promise<InvariantCheck> {
  const rows = await client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
    SELECT c."id" AS "customerCreditId", c."customerId", c."issuedAmount", c."currency"::text AS "currency",
           COALESCE(SUM(a."amount"), 0) AS "appliedAmount"
    FROM "customer_credits" c
    JOIN "customer_credit_applications" a ON a."customerCreditId" = c."id"
    GROUP BY c."id"
    HAVING COALESCE(SUM(a."amount"), 0) > c."issuedAmount"
  `);
  return check('STORE_CREDIT_APPLIED_WITHIN_ISSUED', 'INVARIANT', 'Store credit applied never exceeds store credit issued', rows);
}

async function deliveredTrackedLinesDeducted(client: Client): Promise<InvariantCheck> {
  // Lines sold before the product's verified opening count are already inside
  // that count, so they are not exceptions (same rule as the deduct action).
  const timezone = getBusinessTimezone();
  const rows = await client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
    SELECT o."id" AS "orderId", o."orderNumber", o."deliveredAt", i."id" AS "itemId",
           i."productNameSnapshot" AS "productName", i."quantity"
    FROM "sales_orders" o
    JOIN "sales_order_items" i ON i."salesOrderId" = o."id"
    JOIN "products" p ON p."id" = i."productId"
    WHERE o."fulfillmentStatus" IN ('DELIVERED', 'PARTIALLY_RETURNED', 'RETURNED')
      AND p."trackStock" = true
      AND EXISTS (
        SELECT 1 FROM "stock_movements" m
        WHERE m."productId" = p."id" AND m."movementType" = 'OPENING_BALANCE'
          AND ((m."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timezone})::date <= o."orderDate"
      )
      AND NOT EXISTS (
        SELECT 1 FROM "sales_order_stock_fulfillments" f
        WHERE f."salesOrderItemId" = i."id" AND f."status" = 'ACTIVE'
      )
    ORDER BY o."orderNumber", i."createdAt"
  `);
  return check(
    'DELIVERED_TRACKED_LINES_DEDUCTED',
    'EXCEPTION_LIST',
    'Delivered sales whose tracked stock was never deducted',
    rows
  );
}

import { Currency, Prisma, ServiceAuditAction, ServiceAuditRecordType } from '@prisma/client';
import { isProductCostMissing } from '../../../../../shared/product-cost-missing';
import { requireCurrentAdmin } from '../../../lib/admin-verification';
import { NotFoundError } from '../../../lib/errors';
import { prisma } from '../../../lib/prisma';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { writeServiceAudit } from '../audit/service-audit';
import { assertServiceAdmin } from '../authorization/service-policy';
import type { RequestContext, ServiceMutationUser } from '../domain/service-types';
import { CostSourceIndex, parseCostCsv, type CostMatch, type CostSource } from './product-cost-fill.matcher';
import type { ApplyCostFillInput, PreviewCostFillInput } from './product-import.validator';

export interface CostFillRow extends CostMatch {
  productId: string;
  sku: string;
  code: string;
  name: string;
  brand: string | null;
}

/**
 * Fills the cost price of products that have none, from the same product (code
 * and name) in an uploaded file or elsewhere in the catalogue. An existing cost
 * is never changed, and stock already received keeps its recorded value.
 */
export class ProductCostFillService {
  static async preview(input: PreviewCostFillInput, user: ServiceMutationUser) {
    assertServiceAdmin(user);
    const file = input.csvText ? parseCostCsv(input.csvText) : null;
    const products = await prisma.product.findMany({
      where: { isActive: true },
      select: {
        id: true, sku: true, name: true, model: true, brand: true, costPrice: true, costBasis: true, averageCostUsd: true, priceCurrency: true,
        externalIdentifiers: { select: { externalCode: true } },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const codesOf = (product: (typeof products)[number]) =>
      [...new Set([product.model, ...product.externalIdentifiers.map((item) => item.externalCode)].map((code) => code.trim()).filter(Boolean))];

    const sources: CostSource[] = [...(file?.sources ?? [])];
    for (const product of products) {
      const cost = product.priceCurrency === Currency.USD && product.costPrice?.greaterThan(0) ? product.costPrice
        : product.costBasis !== 'MISSING' && product.averageCostUsd?.greaterThan(0) ? product.averageCostUsd : null;
      if (!cost || Number(cost.toFixed(2)) <= 0) continue;
      for (const code of codesOf(product)) sources.push({ code, name: product.name, costUsd: cost.toFixed(2), origin: 'APP', productId: product.id });
    }

    const index = new CostSourceIndex(sources);
    const missing = products.filter(isProductCostMissing);
    // Costs are in USD; a product priced in LBP is left for its own pricing form.
    const fillable = missing.filter((product) => product.priceCurrency === Currency.USD);
    const rows: CostFillRow[] = fillable.flatMap((product) => {
      const codes = codesOf(product);
      const match = index.match({ productId: product.id, codes, name: product.name });
      return match ? [{ productId: product.id, sku: product.sku, code: codes[0] ?? product.model, name: product.name, brand: product.brand, ...match }] : [];
    });
    rows.sort((left, right) => Number(left.status === 'CHECK') - Number(right.status === 'CHECK'));
    return {
      rows,
      counts: {
        missing: missing.length,
        matched: rows.filter((row) => row.status === 'MATCH').length,
        check: rows.filter((row) => row.status === 'CHECK').length,
        notFound: fillable.length - rows.length,
        otherCurrency: missing.length - fillable.length,
        fileCosts: file?.sources.length ?? 0,
        fileWithoutCost: file?.rowsWithoutCost ?? 0,
      },
    };
  }

  static async apply(input: ApplyCostFillInput, user: ServiceMutationUser, context: RequestContext) {
    assertServiceAdmin(user);
    return runFinancialTransaction(async (tx) => {
      await requireCurrentAdmin(user.userId, { action: 'FILL_MISSING_PRODUCT_COSTS', recordType: 'PRODUCT', recordId: input.items[0].productId, ipAddress: context.ipAddress, domainLabel: 'product pricing changes' }, tx);
      const actor = await tx.user.findUnique({ where: { id: user.userId }, select: { fullName: true, username: true } });
      if (!actor) throw new NotFoundError('User not found');
      const products = new Map((await tx.product.findMany({
        where: { id: { in: input.items.map((item) => item.productId) } },
        select: { id: true, isActive: true, costPrice: true, costBasis: true, priceCurrency: true },
      })).map((product) => [product.id, product]));

      let filled = 0;
      for (const item of input.items) {
        const product = products.get(item.productId);
        // The list may be minutes old: a cost saved meanwhile always wins.
        if (!product?.isActive || product.priceCurrency !== Currency.USD || !isProductCostMissing(product)) continue;
        await tx.product.update({ where: { id: product.id }, data: { costPrice: new Prisma.Decimal(item.costUsd), updatedById: user.userId } });
        await writeServiceAudit({
          recordType: ServiceAuditRecordType.PRODUCT, recordId: product.id, action: ServiceAuditAction.CHANGE_PRICE,
          changedById: user.userId, changedByName: actor.fullName, changedByUsername: actor.username,
          reason: 'Missing cost filled from the same product code and name',
          beforeValues: { costPrice: product.costPrice?.toFixed(2) ?? null }, afterValues: { costPrice: item.costUsd },
          requestId: context.requestId, ipAddress: context.ipAddress,
        }, tx);
        filled += 1;
      }
      return { filled, skipped: input.items.length - filled };
    }, { timeoutMs: 120_000 });
  }
}

import type { Prisma } from '@prisma/client';
import { NotFoundError, ValidationError } from '../../lib/errors';
import { businessDateToPrisma, todayInBusinessTimezone } from '../financial/domain/business-date';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { prisma } from '../../lib/prisma';

type Tx = Prisma.TransactionClient;

/**
 * Admin control for the shop's default sales tax profile. The shop is not VAT-registered, so the
 * owner needs a click-only way to make new sales zero-rated. Stored sales, invoices and receipts
 * keep their own tax snapshots: only items priced after the change use the new default.
 */
export async function taxSettings(tx: Tx = prisma) {
  const today = businessDateToPrisma(todayInBusinessTimezone());
  const profiles = await tx.taxProfile.findMany({
    where: { isActive: true },
    include: { taxRate: true, _count: { select: { products: { where: { isActive: true } } } } },
    orderBy: { code: 'asc' },
  });
  const productsWithOwnProfile = await tx.product.count({ where: { isActive: true, taxProfileId: { not: null } } });
  return {
    profiles: profiles.map(profile => ({
      id: profile.id, code: profile.code, name: profile.name, nameAr: profile.nameAr,
      ratePercent: profile.taxRate.ratePercent.toFixed(3), isDefault: profile.isDefault,
      effective: profile.taxRate.isActive && profile.taxRate.effectiveFrom <= today && (!profile.taxRate.effectiveTo || profile.taxRate.effectiveTo >= today),
      productCount: profile._count.products,
    })),
    productsWithOwnProfile,
  };
}

export function setDefaultTaxProfile(input: { taxProfileId: string; userId: string }) {
  return runFinancialTransaction(tx => setDefaultTaxProfileIn(tx, input));
}

export async function setDefaultTaxProfileIn(tx: Tx, input: { taxProfileId: string; userId: string }) {
  const today = businessDateToPrisma(todayInBusinessTimezone());
  const profile = await tx.taxProfile.findFirst({ where: { id: input.taxProfileId, isActive: true }, include: { taxRate: true } });
  if (!profile) throw new NotFoundError('Tax profile not found');
  const rate = profile.taxRate;
  if (!rate.isActive || rate.effectiveFrom > today || (rate.effectiveTo && rate.effectiveTo < today)) {
    throw new ValidationError('This tax profile has no rate in effect today');
  }
  const previous = await tx.taxProfile.findFirst({ where: { isDefault: true, isActive: true }, select: { id: true, code: true } });
  if (previous?.id !== profile.id) {
    // Clear first: a partial unique index allows only one active default.
    await tx.taxProfile.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    await tx.taxProfile.update({ where: { id: profile.id }, data: { isDefault: true } });
    await tx.activityLog.create({ data: { userId: input.userId, action: 'TAX_DEFAULT_PROFILE_CHANGED', entityType: 'TAX_PROFILE', entityId: profile.id,
      details: { from: previous?.code ?? null, to: profile.code, ratePercent: rate.ratePercent.toFixed(3) } } });
  }
  return taxSettings(tx);
}

/** Makes every active product follow the default profile; `expectedCount` is the count the admin confirmed. */
export function applyDefaultToAllProducts(input: { expectedCount: number; userId: string }) {
  return runFinancialTransaction(tx => applyDefaultToAllProductsIn(tx, input), { timeoutMs: 120_000 });
}

export async function applyDefaultToAllProductsIn(tx: Tx, input: { expectedCount: number; userId: string }) {
  const where = { isActive: true, taxProfileId: { not: null } } satisfies Prisma.ProductWhereInput;
  const count = await tx.product.count({ where });
  if (count !== input.expectedCount) throw new ValidationError(`The number of products changed to ${count}; review and confirm again`);
  if (count === 0) return { updated: 0, settings: await taxSettings(tx) };
  const updated = await tx.product.updateMany({ where, data: { taxProfileId: null } });
  const defaultProfile = await tx.taxProfile.findFirst({ where: { isDefault: true, isActive: true }, select: { id: true, code: true } });
  await tx.activityLog.create({ data: { userId: input.userId, action: 'TAX_PRODUCTS_SET_TO_DEFAULT', entityType: 'TAX_PROFILE', entityId: defaultProfile?.id ?? input.userId,
    details: { products: updated.count, defaultProfile: defaultProfile?.code ?? null } } });
  return { updated: updated.count, settings: await taxSettings(tx) };
}

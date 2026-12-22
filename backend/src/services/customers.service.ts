import { notifyCustomerCreated } from '../features/notifications/created-notices';
import { assertInScope, writeBranch, type BranchScope } from '../features/branches/branch-scope';
import { runFinancialTransaction } from '../features/financial/infrastructure/transaction';
import { CustomersRepository } from '../repositories/customers.repository';
import { AuthorizationError, NotFoundError, ValidationError } from '../lib/errors';
import { Prisma } from '@prisma/client';
import { ReceivablesService } from '../features/financial/receivables/receivables.service';
import { findSearchMatchIds } from '../lib/search-query';
import { normalizePhoneTerm, normalizeSearchTerm } from '../lib/search-normalize';

/** A quick-add phone needs this many digits to be matched (the form allows 5–20 characters). */
export const MIN_PHONE_DIGITS = 5;

export class CustomersService {
  static async createCustomer(data: { name: string; phone: string; address?: string | null; notes?: string | null; creditLimit?: string | null; createdBy: string }, scope: BranchScope, actor?: { role: string }) {
    assertCreditLimitPermission(data, actor);
    const branchId = writeBranch(scope);
    return runFinancialTransaction(async tx => {
      if (await CustomersRepository.findByPhone(data.phone, branchId, tx)) {
        throw new ValidationError('A customer with this phone number already exists.');
      }
      const created = await CustomersRepository.create({
        branchId,
        name: data.name,
        phone: data.phone,
        address: data.address,
        notes: data.notes,
        createdBy: data.createdBy,
        ...(data.creditLimit !== undefined ? { creditLimit: data.creditLimit } : {}),
      }, tx);
      await notifyCustomerCreated(tx, created, data.createdBy);
      return created;
    });
  }

  /**
   * The phone's quick add (owner rule, 2026-12-17): the same phone number is the
   * same customer. A phone that matches a customer of this branch, digits only,
   * answers that customer (`matched: true`) instead of a duplicate; otherwise the
   * customer is created in the branch. One lock per branch and number makes two
   * phones adding the same number at once (or one replaying) meet the same row.
   */
  static async createOrMatchCustomer(data: { name: string; phone: string; address?: string | null; notes?: string | null; createdBy: string }, scope: BranchScope) {
    const branchId = writeBranch(scope);
    const digits = normalizePhoneTerm(data.phone);
    if (digits.length < MIN_PHONE_DIGITS) throw new ValidationError(`Enter a phone number with at least ${MIN_PHONE_DIGITS} digits.`);
    return runFinancialTransaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`customer-phone:${branchId}:${digits}`}))`;
      const existing = await CustomersRepository.findByPhoneDigits(digits, branchId, tx);
      if (existing) return { ...existing, matched: true as const };
      const created = await CustomersRepository.create({
        branchId,
        name: data.name,
        phone: data.phone,
        address: data.address || null,
        notes: data.notes || null,
        createdBy: data.createdBy,
      }, tx);
      await notifyCustomerCreated(tx, created, data.createdBy);
      return { ...created, matched: false as const };
    });
  }

  /**
   * Lists customers, optionally with each one's financial figures attached.
   *
   * The financial figures come from the receivables computation rather than
   * from anything calculated here: the customers list and the receivables page
   * must never disagree about what a customer owes. Enrichment is a single
   * extra call covering the whole page, which is what replaced the previous
   * one-balance-request-per-row behaviour in the UI.
   */
  static async listCustomers(params: {
    skip?: number;
    take?: number;
    search?: string;
    sortBy?: 'name' | 'createdAt' | 'updatedAt' | 'outstanding' | 'overdue' | 'lastPayment';
    sortOrder?: 'asc' | 'desc';
    includeFinancial?: boolean;
    filter?: 'withBalance' | 'overdue' | 'noDebt' | 'inactive' | 'sameName';
  }, scope: BranchScope) {
    const { includeFinancial, filter, ...requestedListParams } = params;
    const financialSort = ['outstanding', 'overdue', 'lastPayment'].includes(params.sortBy ?? '');
    const needsFinancialView = financialSort || Boolean(filter);
    const listParams: Parameters<typeof CustomersRepository.findAll>[0] = needsFinancialView
      ? {
          ...requestedListParams,
          skip: undefined,
          take: undefined,
          sortBy: financialSort
            ? 'createdAt'
            : requestedListParams.sortBy as 'name' | 'createdAt' | 'updatedAt' | undefined,
        }
      : requestedListParams as Parameters<typeof CustomersRepository.findAll>[0];
    const [{ customers: found, total }, namePhoneMatchedIds, liveNames] = await Promise.all([
      CustomersRepository.findAll(listParams, scope),
      findSearchMatchIds('customerNamePhone', params.search, undefined, scope),
      CustomersRepository.findLiveNames(scope),
    ]);
    const nameKey = (name: string) => normalizeSearchTerm(name).trim();
    const nameCounts = new Map<string, number>();
    for (const { name } of liveNames)
      nameCounts.set(nameKey(name), (nameCounts.get(nameKey(name)) ?? 0) + 1);
    const customers = found.map((customer) => ({
      ...customer,
      sameNameCount: nameCounts.get(nameKey(customer.name)) ?? 1,
    }));

    const namePhoneMatchSet = namePhoneMatchedIds === null
      ? null
      : new Set(namePhoneMatchedIds);
    const customersWithMatchInfo = namePhoneMatchSet === null
      ? customers
      : customers.map((customer) => ({
          ...customer,
          matchedInNotesOnly: !namePhoneMatchSet.has(customer.id),
        }));

    if ((!includeFinancial && !needsFinancialView) || customersWithMatchInfo.length === 0) {
      return { customers: customersWithMatchInfo, total };
    }

    const projections = await ReceivablesService.computeReceivableProjections({
      scope,
      customerIds: customersWithMatchInfo.map((customer) => customer.id),
    });

    let enriched = customersWithMatchInfo.map((customer) => ({
        ...customer,
        financial: projections.get(customer.id) ?? null,
      }));

    if (filter === 'withBalance') enriched = enriched.filter((row) => Number(row.financial?.outstanding ?? 0) > 0);
    if (filter === 'overdue') enriched = enriched.filter((row) => Number(row.financial?.overdueAmount ?? 0) > 0);
    if (filter === 'noDebt') enriched = enriched.filter((row) => (row.financial?.openDebtCount ?? 0) === 0 && (row.financial?.activePlanCount ?? 0) === 0);
    if (filter === 'inactive') enriched = enriched.filter((row) => !row.isActive);
    if (filter === 'sameName') {
      // Sorted by name so each group of same-name customers sits together.
      enriched = enriched
        .filter((row) => row.sameNameCount > 1)
        .sort((left, right) => nameKey(left.name).localeCompare(nameKey(right.name)));
    }

    if (financialSort) {
      const direction = params.sortOrder === 'asc' ? 1 : -1;
      enriched.sort((left, right) => {
        if (params.sortBy === 'lastPayment') {
          return direction * String(left.financial?.lastPaymentDate ?? '').localeCompare(String(right.financial?.lastPaymentDate ?? ''));
        }
        const leftValue = Number(params.sortBy === 'overdue' ? left.financial?.overdueAmount : left.financial?.outstanding) || 0;
        const rightValue = Number(params.sortBy === 'overdue' ? right.financial?.overdueAmount : right.financial?.outstanding) || 0;
        return direction * (leftValue - rightValue);
      });
    }

    const filteredTotal = enriched.length;
    if (needsFinancialView) {
      const start = params.skip ?? 0;
      enriched = enriched.slice(start, start + (params.take ?? 10));
    }
    return { customers: enriched, total: needsFinancialView ? filteredTotal : total };
  }

  static async getCustomer(id: string, scope: BranchScope) {
    const customer = await CustomersRepository.findById(id, scope);
    if (!customer) throw new NotFoundError('Customer not found');
    assertInScope(customer.branchId, scope, 'Customer not found');
    return customer;
  }

  static async getCustomerWithFinancial(id: string, scope: BranchScope) {
    const customer = await this.getCustomer(id, scope);
    const projections = await ReceivablesService.computeReceivableProjections({
      scope, customerIds: [id],
    });
    return { ...customer, financial: projections.get(id) ?? null };
  }

  static async updateCustomer(id: string, data: { name?: string; phone?: string; address?: string | null; notes?: string | null; creditLimit?: string | null; isActive?: boolean }, scope: BranchScope, actor?: { role: string }) {
    assertCreditLimitPermission(data, actor);
    return runFinancialTransaction(async tx => {
      const customer = await CustomersRepository.findById(id, scope, tx);
      if (!customer) throw new NotFoundError('Customer not found');
      assertInScope(customer.branchId, scope, 'Customer not found');
      writeBranch(scope);
      if (data.phone && data.phone !== customer.phone) {
        if (await CustomersRepository.findByPhone(data.phone, customer.branchId, tx)) {
          throw new ValidationError('A customer with this phone number already exists.');
        }
      }

      const updateData: Prisma.CustomerUpdateInput = {};
      if (data.name !== undefined) updateData.name = data.name;
      if (data.phone !== undefined) updateData.phone = data.phone;
      if (data.address !== undefined) updateData.address = data.address;
      if (data.notes !== undefined) updateData.notes = data.notes;
      if (data.creditLimit !== undefined) updateData.creditLimit = data.creditLimit;
      if (data.isActive !== undefined) updateData.isActive = data.isActive;
      return CustomersRepository.update(id, updateData, scope, tx);
    });
  }

  static async deleteCustomer(id: string, scope: BranchScope) {
    return runFinancialTransaction(async tx => {
      const customer = await CustomersRepository.findById(id, scope, tx);
      if (!customer) throw new NotFoundError('Customer not found');
      assertInScope(customer.branchId, scope, 'Customer not found');
      writeBranch(scope);
      return CustomersRepository.softDelete(id, scope, tx);
    });
  }
}

export function assertCreditLimitPermission(data: { creditLimit?: string | null }, actor?: { role: string }) {
  if (data.creditLimit !== undefined && actor?.role !== 'ADMIN') {
    throw new AuthorizationError('Only an ADMIN can configure customer credit limits / تعديل حد الائتمان متاح للمسؤول فقط');
  }
}

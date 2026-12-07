import { ReceivablesService } from '../receivables/receivables.service';
import { PaymentPromiseStatus } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { prisma } from '../../../lib/prisma';
import { NotFoundError, ValidationError } from '../../../lib/errors';
import { scopeWhere, writeBranch, type BranchScope } from '../../branches/branch-scope';
import { runFinancialTransaction } from '../infrastructure/transaction';
import { businessDateToPrisma, todayInBusinessTimezone } from '../domain/business-date';
import { moneyToApiString, sumMoney } from '../domain/money';
import { COLLECTIONS_CONFIG } from './collections.config';
import { addDays, dateOnly, deriveFollowUp, resolvePromise, type CollectionBalance } from './collections.domain';
import type { CreateFollowUp } from './collections.validator';

export class CollectionsService {
  static async history(scope: BranchScope, customerIds?: string[]) {
    const where = { ...scopeWhere(scope), ...(customerIds ? { customerId: { in: customerIds } } : {}) };
    const [followUps, promises] = await Promise.all([
      prisma.collectionFollowUp.findMany({ where, orderBy: [{ contactedAt: 'desc' }, { id: 'desc' }] }),
      prisma.paymentPromise.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
    ]);
    return { followUps, promises };
  }

  static async refreshPromises(scope: BranchScope) {
    const today = todayInBusinessTimezone();
    // Re-reading resolved windows also corrects a kept promise after a receipt void.
    // Only changed results are written; repeats leave resolvedOn unchanged.
    const recentlyResolved = businessDateToPrisma(addDays(today, -COLLECTIONS_CONFIG.refreshResolvedDays));
    await runFinancialTransaction(async tx => {
      // Open promises, plus recently settled ones (a late void or correction can still change them).
      const promises = await tx.paymentPromise.findMany({ where: { ...scopeWhere(scope), followUp: { voidedAt: null },
        OR: [{ status: 'OPEN' }, { status: { in: ['KEPT', 'PARTLY_KEPT', 'BROKEN'] }, resolvedOn: { gte: recentlyResolved } }] }, orderBy: { createdAt: 'desc' } });
      if (!promises.length) return;
      const payments = await tx.payment.findMany({ where: { ...scopeWhere(scope), customerId: { in: [...new Set(promises.map(p => p.customerId))] } }, orderBy: { paymentDate: 'asc' } });
      const allPromises = await tx.paymentPromise.findMany({ where: { ...scopeWhere(scope), customerId: { in: [...new Set(promises.map(p => p.customerId))] }, followUp: { voidedAt: null } } });
      for (const promise of promises) {
        const customerPayments = payments.filter(payment => payment.customerId === promise.customerId);
        const result = resolvePromise(promise, customerPayments, today);
        // Already-replaced promises never count as "newer": a late-logged promise is dated
        // before the one it replaced and must stay open.
        const newer = allPromises.some(other => other.customerId === promise.customerId && other.id !== promise.id
          && other.status !== 'REPLACED' && other.createdAt >= promise.createdAt);
        const status = result.status === 'OPEN' && newer ? 'REPLACED' : result.status;
        if (promise.status === status && promise.paidTowardAmount.equals(result.paidTowardAmount)) continue;
        let resolvedOn: Date | null = null;
        if (status === 'BROKEN' || status === 'PARTLY_KEPT') resolvedOn = businessDateToPrisma(addDays(dateOnly(promise.promisedDate), 1));
        if (status === 'KEPT') {
          const keptDate = customerPayments.find(payment => resolvePromise(promise, customerPayments, dateOnly(payment.paymentDate)).status === 'KEPT');
          resolvedOn = businessDateToPrisma(keptDate ? dateOnly(keptDate.paymentDate) : today);
        }
        await tx.paymentPromise.update({ where: { id: promise.id }, data: { status: status as PaymentPromiseStatus, paidTowardAmount: new Decimal(result.paidTowardAmount), resolvedOn } });
      }
    });
  }

  /** Payment success is independent of collections maintenance. */
  static async refreshAfterPayment(scope: BranchScope) {
    await this.safeRefresh(scope, 'next receivables read will retry');
  }

  /** Reads must never fail because promise maintenance did (e.g. a race with a new promise). */
  static async safeRefresh(scope: BranchScope, retryNote = 'next read will retry') {
    try { await this.refreshPromises(scope); }
    catch (error) { console.error(`Collections promise refresh failed; ${retryNote}`, error instanceof Error ? error.name : 'UnknownError'); }
  }

  static async enrich<T extends CollectionBalance & { customer: { id: string } }>(items: T[], scope: BranchScope, today = todayInBusinessTimezone()) {
    const history = await this.history(scope, items.map(item => item.customer.id));
    return items.map(item => ({ ...item, ...deriveFollowUp(item, history.followUps.filter(f => f.customerId === item.customer.id), history.promises.filter(p => p.customerId === item.customer.id), today) }));
  }

  static async log(input: CreateFollowUp, userId: string, scope: BranchScope) {
    const branchId = writeBranch(scope);
    const customer = await prisma.customer.findFirst({ where: { id: input.customerId, ...scopeWhere(scope), deletedAt: null } });
    if (!customer) throw new NotFoundError('Customer not found');
    // Read the existing balance authority; no parallel balance calculation.
    return runFinancialTransaction(async tx => {
      // Serialize all collection writers for this customer (also prevents two OPENs).
      await tx.$queryRaw`SELECT id FROM customers WHERE id = ${input.customerId}::uuid FOR UPDATE`;
      const projections = await ReceivablesService.computeReceivableProjections({ customerIds: [input.customerId], scope });
      const outstanding = projections.get(input.customerId)?.outstanding ?? '0.00';
      if (input.promise && new Decimal(input.promise.amount).greaterThan(outstanding)) throw new ValidationError('Promise to Pay cannot exceed outstanding');
      // A late-logged call is dated to its day (mid-morning business time), so history,
      // retries and the promise window all start from when the call really happened.
      const today = todayInBusinessTimezone();
      const contactedOn = input.contactedOn ?? today;
      const now = contactedOn === today ? new Date() : new Date(`${contactedOn}T09:00:00Z`);
      const followUp = await tx.collectionFollowUp.create({ data: {
        customerId: input.customerId, branchId, createdById: userId, contactedAt: now,
        businessDate: businessDateToPrisma(contactedOn), channel: input.channel, outcome: input.outcome,
        note: input.note || null, callBackOn: input.callBackOn ? businessDateToPrisma(input.callBackOn) : null,
      } });
      if (input.promise) {
        await tx.paymentPromise.updateMany({ where: { customerId: input.customerId, status: 'OPEN' }, data: { status: 'REPLACED', resolvedOn: businessDateToPrisma(todayInBusinessTimezone()) } });
        await tx.paymentPromise.create({ data: { customerId: input.customerId, branchId, followUpId: followUp.id,
          promisedAmount: new Decimal(input.promise.amount), promisedDate: businessDateToPrisma(input.promise.date), createdById: userId, createdAt: now } });
      }
      return followUp;
    });
  }

  static async void(id: string, userId: string, scope: BranchScope) {
    writeBranch(scope);
    return runFinancialTransaction(async tx => {
      const record = await tx.collectionFollowUp.findFirst({ where: { id, ...scopeWhere(scope) } });
      if (!record) throw new NotFoundError('Follow-up not found');
      if (record.voidedAt) return record;
      await tx.paymentPromise.updateMany({ where: { followUpId: id }, data: { status: 'REPLACED', resolvedOn: businessDateToPrisma(todayInBusinessTimezone()) } });
      return tx.collectionFollowUp.update({ where: { id }, data: { voidedAt: new Date(), voidedById: userId } });
    });
  }

  static async customer(id: string, scope: BranchScope) {
    const customer = await prisma.customer.findFirst({ where: { id, ...scopeWhere(scope), deletedAt: null } });
    if (!customer) throw new NotFoundError('Customer not found');
    await this.safeRefresh(scope);
    const projection = (await ReceivablesService.computeReceivableProjections({ customerIds: [id], scope })).get(id);
    const history = await this.history(scope, [id]);
    const state = deriveFollowUp(projection ?? { outstanding: '0.00', overdueAmount: '0.00', nextDueDate: null }, history.followUps, history.promises, todayInBusinessTimezone());
    return { ...state, nextDueAmount: projection?.nextDueAmount, outstanding: projection?.outstanding ?? '0.00', overdueAmount: projection?.overdueAmount ?? '0.00',
      followUps: history.followUps.slice(0, 20), promises: history.promises.slice(0, 20) };
  }

  static async monthlyReport(from: string, to: string, scope: BranchScope) {
    const today = todayInBusinessTimezone();
    const cutoff = to < today ? to : today;
    await this.safeRefresh(scope);
    const history = await this.history(scope);
    const asOfContacts = history.followUps.filter(f => dateOnly(f.businessDate) <= cutoff && (!f.voidedAt || todayInBusinessTimezone(undefined, f.voidedAt) > cutoff)).map(f => ({ ...f, voidedAt: null }));
    const activeFollowUpIds = new Set(asOfContacts.map(f => f.id));
    const contacts = asOfContacts.filter(f => dateOnly(f.businessDate) >= from);
    const promises = history.promises.filter(p => activeFollowUpIds.has(p.followUpId) && todayInBusinessTimezone(undefined, p.createdAt) >= from && todayInBusinessTimezone(undefined, p.createdAt) <= cutoff);
    const ids = [...new Set([...contacts.map(f => f.customerId), ...promises.map(p => p.customerId)])];
    const customers = await prisma.customer.findMany({ where: { id: { in: ids }, ...scopeWhere(scope) }, include: { branch: { select: { name: true } } } });
    const payments = await prisma.payment.findMany({ where: { customerId: { in: ids }, ...scopeWhere(scope) } });
    const rows = customers.map(customer => {
      const received = payments.filter(p => p.customerId === customer.id && (!p.voidedAt || todayInBusinessTimezone(undefined, p.voidedAt) > cutoff));
      const asOf = history.promises.filter(p => activeFollowUpIds.has(p.followUpId) && p.customerId === customer.id && todayInBusinessTimezone(undefined, p.createdAt) <= cutoff).map(p => {
        const later = history.promises.filter(other => activeFollowUpIds.has(other.followUpId) && other.customerId === p.customerId && other.createdAt > p.createdAt && todayInBusinessTimezone(undefined, other.createdAt) <= cutoff).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
        const result = resolvePromise(p, received.map(payment => ({ ...payment, voidedAt: null })), cutoff);
        return { ...p, ...result, resolvedOn: result.status === 'OPEN' ? null : dateOnly(p.promisedDate), status: later && resolvePromise(p, received.map(payment => ({ ...payment, voidedAt: null })), todayInBusinessTimezone(undefined, later.createdAt)).status === 'OPEN' ? 'REPLACED' : result.status };
      });
      const monthPromises = asOf.filter(p => todayInBusinessTimezone(undefined, p.createdAt) >= from);
      const monthContacts = contacts.filter(f => f.customerId === customer.id);
      const label = deriveFollowUp({ outstanding: '1.00', overdueAmount: '0.00', nextDueDate: null }, asOfContacts.filter(f => f.customerId === customer.id), asOf, cutoff).followUpLabel;
      return { customer: { id: customer.id, name: customer.name, phone: customer.phone }, branchId: customer.branchId, branchName: customer.branch.name,
        contacts: monthContacts.length, noAnswer: monthContacts.filter(f => f.outcome === 'NO_ANSWER').length,
        promised: moneyToApiString(sumMoney(monthPromises.map(p => p.promisedAmount))),
        kept: moneyToApiString(sumMoney(monthPromises.filter(p => p.status === 'KEPT').map(p => p.promisedAmount))),
        broken: monthPromises.filter(p => ['BROKEN', 'PARTLY_KEPT'].includes(p.status)).length,
        collected: moneyToApiString(sumMoney(received.filter(p => dateOnly(p.paymentDate) >= from && dateOnly(p.paymentDate) <= cutoff).map(p => p.baseAmount))), status: label };
    }).sort((a, b) => a.customer.name.localeCompare(b.customer.name));
    return { rows, summary: { customersContacted: rows.filter(r => r.contacts > 0).length,
      promisedAmount: moneyToApiString(sumMoney(rows.map(r => r.promised))), keptAmount: moneyToApiString(sumMoney(rows.map(r => r.kept))),
      brokePromise: rows.filter(r => r.broken > 0).length, unreachable: rows.filter(r => r.status === 'Unreachable').length } };
  }
}

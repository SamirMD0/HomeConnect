import { Prisma, type CashBox } from '@prisma/client';
import { AuthenticationError, AuthorizationError, NotFoundError } from '../../lib/errors';
import type { BranchScope } from '../branches/branch-scope';
import { businessDateToPrisma, prismaDateToBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import { treasuryBoxVisible, type TreasuryTx } from './treasury-policy';

export async function treasuryReadContext(tx: TreasuryTx, userId: string, scope: BranchScope) {
  const actor = await tx.user.findUnique({ where: { id: userId }, select: { id: true, fullName: true, username: true, role: true, isActive: true, deletedAt: true } });
  if (!actor || !actor.isActive || actor.deletedAt) throw new AuthenticationError('This account can no longer access funds boxes');
  if (!['ADMIN', 'EMPLOYEE', 'ACCOUNTANT'].includes(actor.role)) throw new AuthorizationError();
  const branches = await tx.branch.findMany({ where: { id: { in: scope.branchIds }, isActive: true,
    ...(actor.role === 'ADMIN' ? {} : { userAccess: { some: { userId: actor.id } } }) }, select: { id: true } });
  const branchIds = branches.map(branch => branch.id);
  const where: Prisma.CashBoxWhereInput = { branchId: { in: branchIds }, ...(actor.role === 'ADMIN' ? {} : { OR: [
    { kind: 'CUSTODY', ownerUserId: actor.id }, { kind: { not: 'CUSTODY' }, keepers: { some: { userId: actor.id } } },
  ], kind: { not: 'CHEQUE_WALLET' } }) };
  return { actor, branchIds, where };
}

const boxInclude = { branch: { select: { id: true, name: true, code: true } }, ownerUser: { select: { id: true, fullName: true, username: true } },
  keepers: { select: { userId: true, user: { select: { fullName: true, username: true } } } } } satisfies Prisma.CashBoxInclude;

export async function listBoxes(tx: TreasuryTx, userId: string, scope: BranchScope) {
  const context = await treasuryReadContext(tx, userId, scope);
  const rows = await tx.cashBox.findMany({ where: context.where, include: boxInclude, orderBy: [{ branchId: 'asc' }, { kind: 'asc' }, { currency: 'asc' }, { name: 'asc' }] });
  const pending = await tx.treasuryVoucher.groupBy({ by: ['fromBoxId'], where: { branchId: { in: context.branchIds }, status: 'PENDING', fromBoxId: { in: rows.map(box => box.id) } }, _sum: { amount: true } });
  const amounts = new Map(pending.map(row => [row.fromBoxId, row._sum.amount ?? new Prisma.Decimal(0)]));
  const written = context.actor.role === 'ADMIN' ? await tx.cheque.groupBy({ by: ['branchId', 'currency', 'bankBoxId'],
    where: { branchId: { in: context.branchIds }, direction: 'OUT', status: 'ISSUED' }, _sum: { amount: true } }) : [];
  const writtenKey = (branchId: string, currency: string, bankId: string | null) => `${branchId}:${currency}:${bankId ?? 'unassigned'}`;
  const writtenAmounts = new Map(written.map(row => [writtenKey(row.branchId, row.currency, row.bankBoxId), row._sum.amount ?? new Prisma.Decimal(0)]));
  return rows.map(box => { const reservedAmount = amounts.get(box.id) ?? new Prisma.Decimal(0);
    const assigned = writtenAmounts.get(writtenKey(box.branchId, box.currency, box.id)) ?? new Prisma.Decimal(0);
    const unassigned = writtenAmounts.get(writtenKey(box.branchId, box.currency, null)) ?? new Prisma.Decimal(0);
    return { ...box, balance: box.balance.toFixed(2),
    ...(context.actor.role === 'ADMIN' && box.kind === 'BANK' ? { chequesWrittenNotCleared: assigned.toFixed(2),
      unassignedChequesWrittenNotCleared: unassigned.toFixed(2), expectedBankBalanceAfterAssignedCheques: box.balance.minus(assigned).toFixed(2) } : {}),
    reservedAmount: reservedAmount.toFixed(2), spendableBalance: box.balance.minus(reservedAmount).toFixed(2), notCountedYet: !box.openedAt,
    closedThrough: box.closedThrough ? prismaDateToBusinessDate(box.closedThrough) : null }; });
}

export async function visibleBox(tx: TreasuryTx, userId: string, scope: BranchScope, id: string) {
  const context = await treasuryReadContext(tx, userId, scope);
  const box = await tx.cashBox.findFirst({ where: { AND: [context.where, { id }] }, include: boxInclude });
  if (!box) throw new NotFoundError('Cash box not found');
  return { ...context, box };
}

export interface StatementQuery { from?: string; to?: string; page: number; pageSize: number }
export function treasurySourceVisible(actor: { id: string; role: string }, voucher: { sourceType: string; createdById: string }) {
  if (actor.role === 'ADMIN') return true;
  if (['CHEQUE_DEPOSIT', 'CHEQUE_OUT', 'CURRENCY_EXCHANGE', 'CUSTOMER_ADVANCE_REFUND'].includes(voucher.sourceType)) return false;
  return voucher.sourceType !== 'EXPENSE' || (actor.role === 'ACCOUNTANT' && voucher.createdById === actor.id);
}
export async function boxStatement(tx: TreasuryTx, userId: string, scope: BranchScope, id: string, query: StatementQuery) {
  const { box, actor } = await visibleBox(tx, userId, scope, id);
  const range = { ...(query.from ? { gte: businessDateToPrisma(query.from) } : {}), ...(query.to ? { lte: businessDateToPrisma(query.to) } : {}) };
  const where: Prisma.TreasuryEntryWhereInput = { boxId: id, businessDate: range };
  const [before, period, total, rows] = await Promise.all([
    query.from ? tx.treasuryEntry.aggregate({ where: { boxId: id, businessDate: { lt: businessDateToPrisma(query.from) } }, _sum: { amount: true } }) : Promise.resolve({ _sum: { amount: null } }),
    tx.treasuryEntry.aggregate({ where, _sum: { amount: true } }), tx.treasuryEntry.count({ where }),
    tx.treasuryEntry.findMany({ where, orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize,
      include: { voucher: { select: { id: true, number: true, type: true, status: true, sourceType: true, sourceId: true, reason: true, createdById: true, createdBy: { select: { fullName: true, username: true } } } } } }),
  ]);
  const opening = before._sum.amount ?? new Prisma.Decimal(0);
  let pageOpening = opening;
  if (query.page > 1 && rows[0]) {
    const first = rows[0];
    const preceding = await tx.treasuryEntry.aggregate({ where: { AND: [where, { OR: [
      { businessDate: { lt: first.businessDate } },
      { businessDate: first.businessDate, createdAt: { lt: first.createdAt } },
      { businessDate: first.businessDate, createdAt: first.createdAt, id: { lt: first.id } },
    ] }] }, _sum: { amount: true } });
    pageOpening = opening.plus(preceding._sum.amount ?? 0);
  }
  let running = pageOpening;
  return { box: { ...box, balance: box.balance.toFixed(2), closedThrough: box.closedThrough ? prismaDateToBusinessDate(box.closedThrough) : null }, openingBalance: opening.toFixed(2),
    closingBalance: opening.plus(period._sum.amount ?? 0).toFixed(2), pageOpeningBalance: pageOpening.toFixed(2), total, page: query.page, pageSize: query.pageSize,
    entries: rows.map(row => { running = running.plus(row.amount); const visible = treasurySourceVisible(actor, row.voucher);
      return { ...row, voucher: visible ? { ...row.voucher, canView: true } : { ...row.voucher, canView: false, number: 'Restricted movement / حركة محجوبة', sourceType: 'RESTRICTED', sourceId: null, reason: null, createdById: null, createdBy: { fullName: '—', username: '—' } },
        businessDate: prismaDateToBusinessDate(row.businessDate), amount: row.amount.toFixed(2), runningBalance: running.toFixed(2) }; }) };
}

export async function voucherDetail(tx: TreasuryTx, userId: string, scope: BranchScope, id: string) {
  const { actor, branchIds } = await treasuryReadContext(tx, userId, scope);
  const voucher = await tx.treasuryVoucher.findFirst({ where: { id, branchId: { in: branchIds } }, include: { branch: { select: { name: true, code: true } },
    fromBox: true, toBox: true, createdBy: { select: { fullName: true, username: true } }, confirmedBy: { select: { fullName: true } }, rejectedBy: { select: { fullName: true } }, entries: true } });
  if (!voucher) throw new NotFoundError('Treasury voucher not found');
  if (!treasurySourceVisible(actor, voucher)) throw new NotFoundError('Treasury voucher not found');
  const fromVisible = voucher.fromBox ? await treasuryBoxVisible(tx, actor, voucher.fromBox) : false;
  const toVisible = voucher.toBox ? await treasuryBoxVisible(tx, actor, voucher.toBox) : false;
  if (!fromVisible && !toVisible) throw new NotFoundError('Treasury voucher not found');
  // Receiving a handover reveals its sender and amount, never another custody balance or statement.
  const reference = (box: CashBox | null, visible: boolean) => box ? { id: visible ? box.id : null, name: box.name, kind: box.kind, currency: box.currency } : null;
  return { ...voucher, fromBoxId: fromVisible ? voucher.fromBoxId : null, toBoxId: toVisible ? voucher.toBoxId : null,
    canDecide: voucher.status === 'PENDING' && voucher.fromBox?.kind === 'CUSTODY' && Boolean(toVisible && voucher.toBox?.kind === 'BRANCH_CASH'),
    fromBox: reference(voucher.fromBox, fromVisible), toBox: reference(voucher.toBox, toVisible),
    entries: voucher.entries.filter(entry => entry.boxId === (fromVisible ? voucher.fromBoxId : null) || entry.boxId === (toVisible ? voucher.toBoxId : null)),
    businessDate: prismaDateToBusinessDate(voucher.businessDate), amount: voucher.amount.toFixed(2), exchangeRate: voucher.exchangeRate.toFixed(6), baseUsd: voucher.baseUsd.toFixed(2) };
}

export async function destinations(tx: TreasuryTx, userId: string, scope: BranchScope, currency: 'USD' | 'LBP') {
  const { actor, branchIds } = await treasuryReadContext(tx, userId, scope);
  return tx.cashBox.findMany({ where: { branchId: { in: branchIds }, currency, isActive: true, kind: { not: 'CHEQUE_WALLET' },
    ...(actor.role === 'ADMIN' ? {} : { OR: [{ kind: { not: 'CUSTODY' } }, { kind: 'CUSTODY', ownerUserId: actor.id }] }) },
    select: { id: true, name: true, kind: true, currency: true, branchId: true, ownerUserId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
}

export async function handovers(tx: TreasuryTx, userId: string, scope: BranchScope) {
  const { where, branchIds } = await treasuryReadContext(tx, userId, scope);
  const ids = (await tx.cashBox.findMany({ where, select: { id: true } })).map(box => box.id);
  const pending = await tx.treasuryVoucher.findMany({ where: { branchId: { in: branchIds }, status: 'PENDING', sourceType: { not: 'CHEQUE_DEPOSIT' }, OR: [{ fromBoxId: { in: ids } }, { toBoxId: { in: ids } }] },
    select: { id: true }, orderBy: { createdAt: 'asc' } });
  return Promise.all(pending.map(voucher => voucherDetail(tx, userId, scope, voucher.id)));
}

export async function dailyCloses(tx: TreasuryTx, userId: string, scope: BranchScope, boxId?: string) {
  const context = await treasuryReadContext(tx, userId, scope);
  if (boxId) await visibleBox(tx, userId, scope, boxId);
  return tx.treasuryDailyClose.findMany({ where: { branchId: { in: context.branchIds }, box: context.where, ...(boxId ? { boxId } : {}) },
    include: { box: { select: { name: true, kind: true } }, closedBy: { select: { fullName: true } } }, orderBy: [{ businessDate: 'desc' }, { closedAt: 'desc' }], take: 200 });
}

export async function shortages(tx: TreasuryTx, userId: string, scope: BranchScope, id?: string, includeSettled = false) {
  const { actor, branchIds } = await treasuryReadContext(tx, userId, scope);
  if (actor.role !== 'ADMIN') throw new AuthorizationError('Only administrators may view staff shortages');
  const rows = await tx.staffShortage.findMany({ where: { branchId: { in: branchIds }, ...(id ? { id } : {}), ...(includeSettled || id ? {} : { settledAt: null, writeOff: null }) },
    include: { writeOff: true, user: { select: { fullName: true, username: true } }, branch: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 500 });
  if (id && !rows.length) throw new NotFoundError('Staff shortage not found');
  return rows;
}

export async function badges(tx: TreasuryTx, userId: string, scope: BranchScope) {
  const { actor, where, branchIds } = await treasuryReadContext(tx, userId, scope);
  const boxes = await tx.cashBox.findMany({ where, select: { id: true, name: true, kind: true, branchId: true, isActive: true, closedThrough: true } });
  const receivers = boxes.filter(box => box.kind !== 'CUSTODY').map(box => box.id);
  const pendingHandovers = await tx.treasuryVoucher.count({ where: { branchId: { in: branchIds }, status: 'PENDING', sourceType: { not: 'CHEQUE_DEPOSIT' }, toBoxId: { in: receivers } } });
  const dates = actor.role === 'ADMIN' ? await tx.treasuryEntry.findMany({ where: { boxId: { in: boxes.filter(box => box.isActive).map(box => box.id) }, businessDate: { lt: businessDateToPrisma(todayInBusinessTimezone()) } },
    distinct: ['boxId', 'businessDate'], select: { boxId: true, businessDate: true } }) : [];
  const byId = new Map(boxes.map(box => [box.id, box]));
  const unclosed = dates.filter(row => !byId.get(row.boxId)?.closedThrough || row.businessDate > byId.get(row.boxId)!.closedThrough!)
    .map(row => ({ boxId: row.boxId, boxName: byId.get(row.boxId)!.name, branchId: byId.get(row.boxId)!.branchId, businessDate: prismaDateToBusinessDate(row.businessDate) }));
  if (actor.role !== 'ADMIN') return { pendingHandovers, unclosedDays: unclosed.length, total: pendingHandovers + unclosed.length, unclosed };
  const today = businessDateToPrisma(todayInBusinessTimezone()), week = new Date(today); week.setUTCDate(week.getUTCDate() + 7);
  const active: Prisma.ChequeWhereInput = { branchId: { in: branchIds }, status: { in: ['ON_HAND', 'DEPOSITED', 'ISSUED'] } };
  const [chequesDueSoon, chequesOverdue] = await Promise.all([
    tx.cheque.count({ where: { ...active, dueDate: { gte: today, lte: week } } }),
    tx.cheque.count({ where: { ...active, dueDate: { lt: today } } }),
  ]);
  return { pendingHandovers, unclosedDays: unclosed.length, total: pendingHandovers + unclosed.length + chequesDueSoon + chequesOverdue, unclosed, chequesDueSoon, chequesOverdue };
}

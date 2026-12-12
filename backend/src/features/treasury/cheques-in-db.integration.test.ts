import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { DebtsService } from '../financial/debts/debts.service';
import { PaymentsService } from '../financial/payments/payments.service';
import { FinancialCorrectionSourceScreen } from '@prisma/client';
import { decideIncomingCheque, listCheques } from './cheques';
import { TreasuryService } from './treasury.service';

describe.runIf(treasuryDbEnabled)('incoming cheque lifecycle', () => {
  let f: TreasuryFixture, customerId: string, debtId: string;
  const today = () => todayInBusinessTimezone();
  const due = () => { const d = new Date(`${today()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 5); return d.toISOString().slice(0, 10); };
  beforeEach(async () => {
    f = await treasuryFixture();
    const customer = await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Synthetic cheque customer', phone: randomUUID(), createdBy: f.admin.id } });
    customerId = customer.id;
    const debt = await f.db.debt.create({ data: { branchId: f.branch.id, customerId, description: 'Cheque acceptance debt', originalAmount: '500',
      baseOriginalAmount: '500', dueDate: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id } });
    debtId = debt.id;
  }, 60000);
  afterEach(async () => { await f?.close(); }, 60000);
  const details = () => ({ number: `IN-${randomUUID()}`, bankName: 'Synthetic Bank', partyName: 'Synthetic drawer', issueDate: today(), dueDate: due() });
  const receive = async (cheque = details()) => {
    await DebtsService.recordDebtPayment(debtId, { amount: '500', currency: 'USD', paymentDate: today(), paymentMethod: 'CHECK',
      idempotencyKey: randomUUID(), cheque }, { userId: f.employee.id, role: 'EMPLOYEE' }, f.scope);
    return f.db.cheque.findFirstOrThrow({ where: { customerId } });
  };
  const action = (chequeId: string, action: 'DEPOSIT' | 'CLEAR' | 'BOUNCE' | 'RETURN', extra: object = {}) =>
    runFinancialTransaction(tx => decideIncomingCheque(tx, { branchId: f.branch.id, userId: f.admin.id, chequeId, action, businessDate: today(), ...extra }));

  it('settles a $500 debt into the wallet, reserves a pending deposit, then moves it to the bank on clearing', async () => {
    const cheque = await receive();
    expect(cheque.status).toBe('ON_HAND');
    expect((await f.db.debt.findUniqueOrThrow({ where: { id: debtId } })).status).toBe('PAID');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: cheque.walletBoxId! } })).balance.toFixed(2)).toBe('500.00');
    const deposited = await action(cheque.id, 'DEPOSIT', { bankBoxId: f.bankUsd.id });
    expect(deposited.status).toBe('DEPOSITED');
    expect((await f.db.treasuryVoucher.findUniqueOrThrow({ where: { id: deposited.depositVoucherId! } })).status).toBe('PENDING');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: cheque.walletBoxId! } })).balance.toFixed(2)).toBe('500.00');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.bankUsd.id } })).balance.toFixed(2)).toBe('0.00');
    const cleared = await action(cheque.id, 'CLEAR');
    expect(cleared.status).toBe('CLEARED');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: cheque.walletBoxId! } })).balance.toFixed(2)).toBe('0.00');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.bankUsd.id } })).balance.toFixed(2)).toBe('500.00');
    expect((await f.db.chequeStatusChange.findMany({ where: { chequeId: cheque.id }, orderBy: { changedAt: 'asc' } })).map(row => row.toStatus)).toEqual(['ON_HAND', 'DEPOSITED', 'CLEARED']);
  });

  it('rejects a bounced deposit and voids the customer payment atomically so debt and wallet return', async () => {
    const cheque = await receive();
    const deposited = await action(cheque.id, 'DEPOSIT', { bankBoxId: f.bankUsd.id });
    await expect(action(cheque.id, 'BOUNCE', { reason: ' ' })).rejects.toThrow(/reason/i);
    await action(cheque.id, 'BOUNCE', { reason: 'Insufficient funds' });
    expect((await f.db.cheque.findUniqueOrThrow({ where: { id: cheque.id } })).status).toBe('BOUNCED');
    expect((await f.db.treasuryVoucher.findUniqueOrThrow({ where: { id: deposited.depositVoucherId! } })).status).toBe('REJECTED');
    expect((await f.db.payment.findUniqueOrThrow({ where: { id: cheque.paymentId! } })).voidReason).toBe('Insufficient funds');
    expect((await f.db.debt.findUniqueOrThrow({ where: { id: debtId } })).status).toBe('UNPAID');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: cheque.walletBoxId! } })).balance.toFixed(2)).toBe('0.00');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.bankUsd.id } })).balance.toFixed(2)).toBe('0.00');
  });

  it('returns an on-hand cheque without a bank step and refuses direct payment void bypasses', async () => {
    const cheque = await receive();
    await expect(PaymentsService.voidPayment(cheque.paymentId!, { reason: 'Use the register', sourceScreen: FinancialCorrectionSourceScreen.API },
      { userId: f.admin.id, role: 'ADMIN' }, f.scope)).rejects.toThrow(/cheque register/i);
    await expect(PaymentsService.correctPayment(cheque.paymentId!, { reason: 'Use the register', paymentDate: today(), paymentMethod: 'CHECK',
      sourceScreen: FinancialCorrectionSourceScreen.API }, { userId: f.admin.id, role: 'ADMIN' }, f.scope)).rejects.toThrow(/cheque register/i);
    await action(cheque.id, 'RETURN', { reason: 'Customer replaced cheque' });
    expect((await f.db.cheque.findUniqueOrThrow({ where: { id: cheque.id } })).status).toBe('RETURNED_TO_CUSTOMER');
    expect((await f.db.debt.findUniqueOrThrow({ where: { id: debtId } })).status).toBe('UNPAID');
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id, type: 'TRANSFER' } })).toBe(0);
  });

  it('requires details and a duplicate reason while allowing an explained duplicate', async () => {
    await expect(DebtsService.recordDebtPayment(debtId, { amount: '500', currency: 'USD', paymentDate: today(), paymentMethod: 'CHECK', idempotencyKey: randomUUID() },
      { userId: f.admin.id, role: 'ADMIN' }, f.scope)).rejects.toThrow(/cheque details/i);
    const cheque = details();
    await receive(cheque);
    const otherDebt = await f.db.debt.create({ data: { branchId: f.branch.id, customerId, description: 'Duplicate cheque debt', originalAmount: '500', baseOriginalAmount: '500',
      dueDate: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id } });
    const input = { amount: '500', currency: 'USD' as const, paymentDate: today(), paymentMethod: 'CHECK' as const, idempotencyKey: randomUUID(), cheque };
    await expect(DebtsService.recordDebtPayment(otherDebt.id, input, { userId: f.admin.id, role: 'ADMIN' }, f.scope)).rejects.toMatchObject({ code: 'CHEQUE_DUPLICATE_REASON_REQUIRED' });
    await DebtsService.recordDebtPayment(otherDebt.id, { ...input, cheque: { ...cheque, duplicateReason: 'Two different customer accounts, verified with bank' } },
      { userId: f.admin.id, role: 'ADMIN' }, f.scope);
    expect(await f.db.cheque.count({ where: { branchId: f.branch.id, number: cheque.number } })).toBe(2);
  });

  it('allows exactly one of two simultaneous clears and preserves one bank transfer', async () => {
    const cheque = await receive();
    const deposited = await action(cheque.id, 'DEPOSIT', { bankBoxId: f.bankUsd.id });
    const results = await Promise.allSettled([action(cheque.id, 'CLEAR'), action(cheque.id, 'CLEAR')]);
    expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(row => row.status === 'rejected')).toHaveLength(1);
    expect(await f.db.treasuryEntry.count({ where: { voucherId: deposited.depositVoucherId! } })).toBe(2);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.bankUsd.id } })).balance.toFixed(2)).toBe('500.00');
  });

  it('enforces admin decisions, branch scope and permitted transitions', async () => {
    const cheque = await receive();
    await expect(runFinancialTransaction(tx => listCheques(tx, f.accountant.id, f.scope))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(runFinancialTransaction(tx => decideIncomingCheque(tx, { branchId: f.branch.id, userId: f.accountant.id,
      chequeId: cheque.id, action: 'DEPOSIT', bankBoxId: f.bankUsd.id, businessDate: today() }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(action(cheque.id, 'CLEAR')).rejects.toMatchObject({ code: 'CHEQUE_STATE_CONFLICT' });
    await expect(runFinancialTransaction(tx => decideIncomingCheque(tx, { branchId: f.foreignBranch.id, userId: f.admin.id,
      chequeId: cheque.id, action: 'DEPOSIT', bankBoxId: f.bankUsd.id, businessDate: today() }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await f.db.user.update({ where: { id: f.admin.id }, data: { role: 'EMPLOYEE' } });
    await f.db.userBranchAccess.create({ data: { userId: f.admin.id, branchId: f.branch.id, grantedById: f.admin.id } });
    await expect(action(cheque.id, 'RETURN', { reason: 'Demoted admin' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('records an optional bank-fee expense in the same transaction as a bounce', async () => {
    await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: f.bankUsd.id,
      countedBalance: '100', businessDate: today() }));
    const cheque = await receive();
    await action(cheque.id, 'DEPOSIT', { bankBoxId: f.bankUsd.id });
    await expect(action(cheque.id, 'BOUNCE', { reason: 'Bank refused payment', bankFee: { amount: '101', boxId: f.bankUsd.id } })).rejects.toThrow(/cash|zero/i);
    expect((await f.db.cheque.findUniqueOrThrow({ where: { id: cheque.id } })).status).toBe('DEPOSITED');
    expect((await f.db.payment.findUniqueOrThrow({ where: { id: cheque.paymentId! } })).voidedAt).toBeNull();
    const bounced = await action(cheque.id, 'BOUNCE', { reason: 'Bank refused payment', bankFee: { amount: '5', boxId: f.bankUsd.id } });
    const fee = await f.db.expense.findUniqueOrThrow({ where: { id: bounced.bankFeeExpenseId! }, include: { category: true } });
    expect([fee.amount.toFixed(2), fee.category.seedKey, fee.categoryKind]).toEqual(['5.00', 'bank_fees', 'EXPENSE']);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.bankUsd.id } })).balance.toFixed(2)).toBe('95.00');
  });

  it('reserves wallet money for cheque actions and refuses ordinary transfers, receipts, expenses and adjustments', async () => {
    const cheque = await receive();
    const common = { branchId: f.branch.id, userId: f.admin.id, businessDate: today() };
    await expect(runFinancialTransaction(tx => TreasuryService.transfer(tx, { ...common, fromBoxId: cheque.walletBoxId!, toBoxId: f.bankUsd.id,
      amount: '1', requestId: randomUUID() }))).rejects.toThrow(/cheque.*(action|register)/i);
    await expect(runFinancialTransaction(tx => TreasuryService.adjustBox(tx, { ...common, boxId: cheque.walletBoxId!, amount: '1',
      reason: 'Not a cheque action', requestId: randomUUID() }))).rejects.toThrow(/cheque.*(action|register)/i);
    await expect(runFinancialTransaction(tx => TreasuryService.receive(tx, { ...common, boxId: cheque.walletBoxId!, amount: '1', currency: 'USD',
      exchangeRate: '1', method: 'OTHER', sourceType: 'CUSTOMER_PAYMENT', sourceId: randomUUID() }))).rejects.toThrow(/cheque.*(action|register)/i);
    await expect(runFinancialTransaction(tx => TreasuryService.expenseMovement(tx, { ...common, boxId: cheque.walletBoxId!, amount: '1', currency: 'USD',
      exchangeRate: '1', capital: false, sourceType: 'EXPENSE', sourceId: randomUUID() }))).rejects.toThrow(/cheque.*(action|register)/i);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: cheque.walletBoxId! } })).balance.toFixed(2)).toBe('500.00');
  });
});

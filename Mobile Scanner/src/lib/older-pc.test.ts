import { describe, expect, it } from 'vitest';
import { explainOlderPc, OLDER_PC_CHEQUE, OLDER_PC_MESSAGE, OLDER_PC_REPAIR } from './older-pc';

describe('a shop PC that still wants a typed reason', () => {
  it.each([
    'Validation failed: reason: Too small: expected string to have >=1 characters',
    'Validation failed: overrideReason: Too small',
    'An adjustment reason is required / x',
    'A rejection reason is required / x',
    'Give a reason of at least 5 characters',
    'Override reason is required',
  ])('is said plainly: %s', (message) => {
    expect(explainOlderPc(message)).toBe(OLDER_PC_MESSAGE);
  });

  it('reads a refused queued action that was sent with no note the same way', () => {
    const invalid = 'The queued action has invalid fields or is missing its target.';
    expect(explainOlderPc(invalid, { voucherId: 'v' }, 'treasury_handover.reject')).toBe(OLDER_PC_MESSAGE);
    expect(explainOlderPc(invalid, { transferId: 't', reason: 'Not needed' }, 'stock_transfer.cancel')).toBe(invalid);
    expect(explainOlderPc(invalid, { productId: 'p' }, 'card.print_request')).toBe(invalid);
  });

  it('explains an expense, a bounce and a repeated cheque sent to an older PC', () => {
    const invalid = 'The queued action has invalid fields or is missing its target.';
    expect(explainOlderPc(invalid, { amount: '5' }, 'expense.create')).toBe(OLDER_PC_MESSAGE);
    expect(explainOlderPc(invalid, { amount: '5', note: 'Rent' }, 'expense.create')).toBe(invalid);
    expect(explainOlderPc(invalid, { chequeId: 'q' }, 'cheque.bounce')).toBe(OLDER_PC_MESSAGE);
    expect(explainOlderPc(invalid, { cheque: { allowDuplicate: true } }, 'cheque.receive')).toBe(OLDER_PC_CHEQUE);
    expect(explainOlderPc(invalid, { cheque: {} }, 'cheque.receive')).toBe(invalid);
  });

  it('explains a repair answer or quantity sent to an older PC', () => {
    const invalid = 'The queued action has invalid fields or is missing its target.';
    expect(explainOlderPc(invalid, { status: 'IN_WORKSHOP_REPAIR', repairById: 'a' }, 'service_job.status')).toBe(OLDER_PC_REPAIR);
    expect(explainOlderPc(invalid, { quantity: 3 }, 'service_job.create')).toBe(OLDER_PC_REPAIR);
    expect(explainOlderPc(invalid, { status: 'READY_FOR_PICKUP' }, 'service_job.status')).toBe(invalid);
  });

  it('leaves every other message as it is', () => {
    for (const message of ['Only 2 units are unassigned', 'Stock changed meanwhile', 'Return window expired on 2026-12-01. An admin has to allow the late return.',
      'Return window expired on 2026-12-01; an admin override reason is required', 'Validation failed: quantity: Required']) {
      expect(explainOlderPc(message)).toBe(message);
    }
  });
});

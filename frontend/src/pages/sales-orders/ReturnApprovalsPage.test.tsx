import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { ReviewedSalesReturn, SalesReturnRequest } from '../../features/sales-orders/types/sales-orders.types';
import { RequestRow, ReviewRow } from './ReturnApprovalsPage';

const request = (overrides: Partial<SalesReturnRequest> = {}): SalesReturnRequest => ({
  id: 'r1', salesOrderId: 'o1', orderNumber: 'SO-1', customer: { id: 'c1', name: 'Rami', phone: '1' }, status: 'PENDING',
  lines: [{ productName: 'Fridge', quantity: 2, stockDisposition: 'DAMAGED', conditionNote: null }], refundMethod: 'CASH_OUT',
  approvalReasons: ['EMPLOYEE', 'DAMAGED_OR_QUARANTINE'], reason: 'Door is bent', currency: 'USD', totalIncVat: '300.00', baseTotalIncVat: '300.00',
  requestedByName: 'Ali', requestedByRole: 'EMPLOYEE', requestedAt: '2026-12-02T08:00:00.000Z', decidedByName: null, decidedAt: null, decisionReason: null, salesReturn: null,
  ...overrides,
});
const reviewed = (overrides: Partial<ReviewedSalesReturn> = {}): ReviewedSalesReturn => ({
  id: 's1', returnNumber: 'SO-1-R1', salesOrder: { id: 'o1', orderNumber: 'SO-1' }, customer: { id: 'c1', name: 'Rami' }, returnDate: '2026-12-02',
  processedAt: '2026-12-02T08:00:00.000Z', processedByName: 'Nour', reason: 'Changed mind', currency: 'USD', refundMethod: 'NONE', totalIncVat: '50.00',
  baseTotalIncVat: '50.00', receivableReliefAmount: '50.00', refundableAmount: '0.00', items: [{ productNameSnapshot: 'Fan', quantity: 1, stockDisposition: 'SELLABLE' }],
  reviewStatus: 'PENDING_REVIEW', reviewedByName: null, reviewedAt: null, reversal: null, ...overrides,
});
const html = (element: React.ReactElement) => renderToStaticMarkup(<MemoryRouter>{element}</MemoryRouter>);

describe('returns page', () => {
  it('shows an admin why a request needs approval, with approve and reject', () => {
    const markup = html(<RequestRow request={request()} isAdmin onAction={() => undefined} />);
    for (const text of ['2 × Fridge', 'Damaged or under check', 'Employee return', 'Approve', 'Reject', 'Ali']) expect(markup).toContain(text);
  });

  it('gives staff no decision buttons', () => {
    const markup = html(<RequestRow request={request()} isAdmin={false} onAction={() => undefined} />);
    expect(markup).not.toContain('<button');
    expect(markup).toContain('Waiting');
  });

  it('shows a rejected request with its reason', () => {
    const markup = html(<RequestRow request={request({ status: 'REJECTED', decidedByName: 'Samir', decisionReason: 'Item was used' })} isAdmin onAction={() => undefined} />);
    expect(markup).toContain('Item was used');
    expect(markup).not.toContain('<button');
  });

  it('offers review and reverse once, and links the reversal afterwards', () => {
    const open = html(<ReviewRow row={reviewed()} busy={false} onReviewed={() => undefined} onReverse={() => undefined} />);
    expect(open).toContain('Mark reviewed');
    expect(open).toContain('Reverse / عكس');
    const done = html(<ReviewRow row={reviewed({ reviewStatus: 'REVIEWED', reversal: { id: 's2', returnNumber: 'SO-1-R1-REV', processedAt: '2026-12-02T09:00:00.000Z', processedByName: 'Samir', reason: 'Mistake' } })} busy={false} onReviewed={() => undefined} onReverse={() => undefined} />);
    expect(done).toContain('SO-1-R1-REV');
    expect(done).not.toContain('<button');
  });
});

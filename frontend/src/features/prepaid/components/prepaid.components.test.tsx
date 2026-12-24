import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { PrepaidStatusBadge } from './PrepaidStatusBadge';
import { PrepaidBillHistory } from './PrepaidBillHistory';
import { PrepaidDetailsDialog } from './PrepaidDetailsDialog';
import { EditPrepaidPurchaseDialog } from './EditPrepaidPurchaseDialog';
import { RevertPrepaidDeliveryDialog } from './RevertPrepaidDeliveryDialog';
import {
  PrepaidPayment,
  PrepaidPurchase,
  PrepaidUser,
} from '../types/prepaid.types';

const admin: PrepaidUser = { id: 'u1', name: 'Admin User', username: 'admin' };

function makeBill(overrides: Partial<PrepaidPayment> = {}): PrepaidPayment {
  return {
    id: `alloc-${overrides.amount ?? '100.00'}-${overrides.paymentDate ?? '2026-07-10'}`,
    paymentId: `pay-${overrides.amount ?? '100.00'}`,
    amount: '100.00',
    paymentDate: '2026-07-10',
    paymentMethod: 'CASH',
    reference: null,
    notes: null,
    recordedBy: admin,
    isVoided: false,
    createdAt: '2026-07-10T10:00:00.000Z',
    ...overrides,
  };
}

const pendingItem: PrepaidPurchase = {
  id: 'p1',
  debtId: 'd1',
  customer: { id: 'c1', name: 'أحمد', phone: '70123456' },
  itemName: 'مكيف هواء',
  fullAmount: '400.00',
  amountPaid: '200.00',
  adminDebt: '-200.00',
  remainingToCollect: '200.00',
  dueDate: '2026-07-30',
  isFullyPaid: false,
  status: 'PENDING',
  notes: null,
  deliveredAt: null,
  deliveryNotes: null,
  deliveredBy: null,
  remainderDebtId: null,
  remainderInstallmentPlanId: null,
  createdBy: admin,
  payments: [
    makeBill({ amount: '150.00', paymentDate: '2026-07-10', reference: 'R-1' }),
    makeBill({ amount: '50.00', paymentDate: '2026-07-20', reference: 'R-2' }),
  ],
  paymentCount: 2,
  createdAt: '2026-07-30T10:00:00.000Z',
  updatedAt: '2026-07-30T10:00:00.000Z',
};

const deliveredItem: PrepaidPurchase = {
  ...pendingItem,
  id: 'p2',
  customer: { id: 'c2', name: 'Omar', phone: '71222333' },
  itemName: 'Fridge',
  fullAmount: '600.00',
  amountPaid: '300.00',
  adminDebt: '0.00',
  remainingToCollect: '300.00',
  status: 'DELIVERED',
  deliveredAt: '2026-07-25',
};

const noop = () => undefined;

describe('deposit to invoice workflow', () => {
  it('lets a converted deposit open its invoice from the deposit details', () => {
    const item = { ...deliveredItem, remainderDebtId: 'invoice-1' };
    const details = renderToStaticMarkup(
      <MemoryRouter>
        <PrepaidDetailsDialog item={item} canMutate={false} onEdit={noop} onRecordPayment={noop} />
      </MemoryRouter>
    );
    expect(details).toContain('/customers/c2?tab=debts&amp;invoice=invoice-1');
    expect(details).toContain('View invoice');
  });
});

describe('prepaid corrections without password confirmation', () => {
  it('renders edit and revert forms without a password field', () => {
    const dialogs = [
      <EditPrepaidPurchaseDialog item={pendingItem} onSuccess={() => undefined} />,
      <RevertPrepaidDeliveryDialog item={deliveredItem} onSuccess={() => undefined} />,
    ];
    for (const dialog of dialogs) {
      const html = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{dialog}</QueryClientProvider>);
      expect(html).toContain('type="submit"');
      expect(html).not.toMatch(/type="password"|accountPassword|Account [Pp]assword/);
    }
  });
});

describe('PrepaidBillHistory', () => {
  it('lists every bill instead of one total', () => {
    const markup = renderToStaticMarkup(
      <PrepaidBillHistory
        payments={[
          makeBill({ amount: '100.00', paymentDate: '2026-07-10', reference: 'R-1' }),
          makeBill({ amount: '50.00', paymentDate: '2026-07-20', reference: 'R-2' }),
          makeBill({ amount: '25.00', paymentDate: '2026-07-30', reference: 'R-3' }),
        ]}
      />
    );

    expect(markup).toContain('$100.00');
    expect(markup).toContain('$50.00');
    expect(markup).toContain('$25.00');
    expect(markup).not.toContain('$175.00');
  });

  it('shows the receipt number, method and who recorded each bill', () => {
    const markup = renderToStaticMarkup(
      <PrepaidBillHistory payments={[makeBill({ reference: 'RCPT-42' })]} />
    );

    expect(markup).toContain('RCPT-42');
    expect(markup).toContain('Receipt / Bill No.');
    expect(markup).toContain('Cash');
    expect(markup).toContain('Admin User');
  });

  it('keeps a voided bill visible but struck through', () => {
    const markup = renderToStaticMarkup(
      <PrepaidBillHistory payments={[makeBill({ amount: '50.00', isVoided: true })]} />
    );

    expect(markup).toContain('$50.00');
    expect(markup).toContain('line-through');
    expect(markup).toContain('Voided');
  });

  it('renders an English empty message when no bill exists yet', () => {
    const markup = renderToStaticMarkup(<PrepaidBillHistory payments={[]} />);
    expect(markup).toContain('No bills recorded yet');
  });
});

describe('PrepaidStatusBadge', () => {
  it('renders each status in English', () => {
    expect(renderToStaticMarkup(<PrepaidStatusBadge status="PENDING" />)).toContain('Prepaid');
    expect(renderToStaticMarkup(<PrepaidStatusBadge status="DELIVERED" />)).toContain('Delivered');
    expect(renderToStaticMarkup(<PrepaidStatusBadge status="CANCELLED" />)).toContain('Cancelled');
  });
});

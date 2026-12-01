import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SalesOrderCancelPreview } from '../types/sales-orders.types';
import { FinancialSection, StockSection } from './SalesOrderCancelDialog';

const preview = (overrides: Partial<SalesOrderCancelPreview> = {}): SalesOrderCancelPreview => ({
  orderNumber: 'SO-1', canCancel: true, decisionRequired: true, blockers: [], activeCounterReceipts: 0,
  stockToRestore: [{ fulfillmentId: 'f1', itemId: 'i1', productName: 'Fridge 18ft', quantity: 2 }],
  linkedFinancial: { type: 'DEBT', id: 'd1', amount: '100.00', currency: 'USD', status: 'UNPAID', alreadyCancelled: false, moneyReceived: false },
  ...overrides,
});

describe('sales order cancel dialog', () => {
  it('lists the stock that will be put back', () => {
    const html = renderToStaticMarkup(<StockSection preview={preview()} />);
    expect(html).toContain('Fridge 18ft');
    expect(html).toContain('+2');
  });

  it('asks whether to cancel an unpaid debt with the sale', () => {
    const html = renderToStaticMarkup(<FinancialSection preview={preview()} cancelLinked={false} setCancelLinked={() => undefined} />);
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('Cancel the debt');
  });

  it('sends the admin to a sales return when money was received', () => {
    const received = preview({ canCancel: false, linkedFinancial: { ...preview().linkedFinancial!, moneyReceived: true } });
    const html = renderToStaticMarkup(<FinancialSection preview={received} cancelLinked={false} setCancelLinked={() => undefined} />);
    expect(html).not.toContain('type="checkbox"');
    expect(html).toContain('Post a sales return instead');
  });
});

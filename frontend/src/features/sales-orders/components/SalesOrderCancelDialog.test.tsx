import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import type { SalesOrderCancelPreview } from '../types/sales-orders.types';
import { Bilingual, FinancialSection, SalesOrderCancelDialog, StockSection } from './SalesOrderCancelDialog';

const preview = (overrides: Partial<SalesOrderCancelPreview> = {}): SalesOrderCancelPreview => ({
  orderNumber: 'SO-1', canCancel: true, suggestReturn: false, decisionRequired: true, blockers: [], activeCounterReceipts: 0,
  stockToRestore: [{ fulfillmentId: 'f1', itemId: 'i1', productName: 'Fridge 18ft', quantity: 2 }],
  linkedFinancial: { type: 'DEBT', id: 'd1', amount: '100.00', currency: 'USD', status: 'UNPAID', alreadyCancelled: false, moneyReceived: false },
  ...overrides,
});

vi.mock('../../../components/ui', async (original) => ({
  ...(await original<object>()),
  Modal: ({ children, footer }: { children: React.ReactNode; footer: React.ReactNode }) => <div>{children}{footer}</div>,
}));

describe('sales order cancel dialog', () => {
  it('asks for no password and no reason, and leaves the debt choice unticked', () => {
    const client = new QueryClient();
    client.setQueryData(['sales-orders', 'o1', 'cancel-preview'], preview());
    const html = renderToStaticMarkup(<QueryClientProvider client={client}><SalesOrderCancelDialog orderId="o1" onClose={() => undefined} /></QueryClientProvider>);
    expect(html).toContain('Fridge 18ft');
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain('<textarea');
    expect(html).toContain('type="checkbox"');
    expect(html).not.toContain('checked=""');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Cancel sale/);
  });

  it("says which deposits go back to the customer's account", () => {
    const text = (depositsToRelease: SalesOrderCancelPreview['depositsToRelease']) => {
      const client = new QueryClient();
      client.setQueryData(['sales-orders', 'o1', 'cancel-preview'], preview({ depositsToRelease }));
      return renderToStaticMarkup(<QueryClientProvider client={client}><SalesOrderCancelDialog orderId="o1" onClose={() => undefined} /></QueryClientProvider>);
    };
    const html = text([{ advanceId: 'd1', amount: '200.00', currency: 'USD' }, { advanceId: 'd2', amount: '895000', currency: 'LBP' }]);
    expect(html).toContain('$200.00 deposit goes back to the customer&#x27;s account');
    expect(html).toContain('895,000 LBP deposit goes back');
    expect(text([])).not.toContain('goes back');
  });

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

  it('puts each language of a blocker on its own line', () => {
    const html = renderToStaticMarkup(<Bilingual text="Post a sales return. / سجّل مرتجعاً." />);
    expect(html).toContain('<span dir="ltr" class="block">Post a sales return.</span>');
    expect(html).toContain('<span dir="rtl" class="block">سجّل مرتجعاً.</span>');
  });
});

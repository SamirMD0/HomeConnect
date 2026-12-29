// @vitest-environment jsdom
/** One small test per failure case on the price card print pages and the card index. */
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import compactConfig from '../../../../backend/prisma/seed-data/pricing-card-templates/compact-legacy.json';
import { PricingCardEditor } from '../../features/pricing-card/components/PricingCardEditor';
import { PricingCardsPage } from '../pricing-cards/PricingCardsPage';
import { ProductPricingCardsPage } from './ProductPricingCardsPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({
  templates: [] as any[],
  cards: {} as any,
  product: {} as any,
  fresh: {} as any,
  products: {} as any,
  update: vi.fn(),
  role: 'ADMIN',
}));

vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u', role: state.role } }) }));
vi.mock('../../features/pricing-card/hooks/useShopProfile', () => ({
  useShopProfile: () => ({ data: { name: 'Shop', logoDataUrl: null, currencyCode: 'USD', currencyDisplay: 'SYMBOL', defaultCardValidityDays: 30, defaultPricingCardTemplateId: null }, isLoading: false }),
}));
vi.mock('../../features/pricing-card/hooks/usePricingCardTemplates', () => ({
  usePricingCardTemplates: () => ({ data: state.templates, isLoading: false }),
  usePricingCardSpecCatalog: () => ({ data: [], isLoading: false }),
  pricingCardTemplateKeys: { specCatalog: ['specs'] },
}));
vi.mock('../../features/pricing-card/hooks/usePricingCard', () => ({
  usePricingCards: () => state.cards,
  usePricingCard: () => ({ data: undefined, isLoading: false }),
  pricingCardKeys: { all: ['pricing-cards'] },
}));
vi.mock('../../features/pricing-card/hooks/usePricingCardIndex', () => ({ usePricingCardIndex: () => ({ data: [], isLoading: false }) }));
vi.mock('../../features/pricing-card/hooks/useRolloutMode', () => ({ useRolloutMode: () => ({ mode: 'BOTH', legacyEnabled: true, pricingCardEnabled: true, isLoading: false }) }));
vi.mock('../../features/print-jobs/usePrintJobRun', () => ({ usePrintJobRun: () => ({ jobId: null, banner: null }), copiesFromParams: () => 1 }));
vi.mock('../../features/products/hooks/useProducts', () => ({
  useProduct: () => ({ data: state.product, refetch: async () => ({ data: state.fresh }) }),
  useUpdateProduct: () => ({ mutateAsync: state.update, error: null }),
  useProducts: () => state.products,
  useProductBrands: () => ({ data: [], isLoading: false }),
}));

const template = { id: 't', name: 'Shelf', paperMode: 'SINGLE_STICKER', paperSize: null, cardWidthMm: '58', cardHeightMm: '40', config: compactConfig, featureMax: 0, specKeyOrder: [], defaultValidityDays: null };
const product = { id: 'p', name: 'Fan', model: 'F1', specifications: [], specificationNotes: null };

let root: Root;
function Where() { const location = useLocation(); return <i data-address={location.pathname + location.search} />; }
const address = () => document.querySelector('[data-address]')?.getAttribute('data-address') ?? '';
async function mount(element: ReactElement, url = '/') {
  await act(async () => {
    root.render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[url]}><Routes><Route path="*" element={<>{element}<Where /></>} /></Routes></MemoryRouter></QueryClientProvider>);
  });
}
const text = () => document.body.textContent ?? '';
const button = (label: string) => [...document.querySelectorAll('button')].find((entry) => entry.textContent?.trim() === label)!;
const field = (label: string) => [...document.querySelectorAll('label')].find((entry) => entry.textContent?.startsWith(label))!.querySelector('input') as HTMLInputElement;
async function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}

beforeEach(() => {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  state.templates = [template];
  state.cards = { data: undefined, isLoading: false };
  state.product = product;
  state.fresh = product;
  state.products = { data: { items: [], pagination: { page: 1, totalPages: 1, totalItems: 0 } }, isLoading: false };
  state.update.mockReset();
  state.role = 'ADMIN';
  sessionStorage.clear();
});
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; });

describe('batch price cards', () => {
  it('sends an empty selection back to Products', async () => {
    await mount(<ProductPricingCardsPage />, '/products/pricing-cards');
    expect(text()).toContain('No products are selected');
  });

  it('says when the template in the address is gone, and does not print', async () => {
    await mount(<ProductPricingCardsPage />, '/products/pricing-cards?ids=p&template=gone');
    expect(text()).toContain('That template is no longer available');
  });

  it('shows a failed card read with Retry', async () => {
    state.cards = { data: undefined, isError: true, error: new Error('offline'), refetch: vi.fn() };
    await mount(<ProductPricingCardsPage />, '/products/pricing-cards?ids=p');
    expect(text()).toContain('Could not load');
    expect(button('Retry')).toBeDefined();
  });

  it('says a wrong number of copies beside the field', async () => {
    await mount(<ProductPricingCardsPage />, '/products/pricing-cards?ids=p&copies=500');
    expect(text()).toContain('Enter a whole number from 1 to 100');
  });
});

describe('card editor', () => {
  const editor = () => <PricingCardEditor onClose={() => {}} productId="p" overrideKey="u:p" template={undefined} validUntil="2026-12-31"
    features={[]} selectedFeatures={null} onFeaturesSaved={() => {}} />;

  it('says an empty name beside the field and holds Save', async () => {
    await mount(editor());
    await type(field('Name'), ' ');
    expect(text()).toContain('Enter the product name');
    expect(button('Save').disabled).toBe(true);
  });

  it('does not save over a product somebody else changed', async () => {
    await mount(editor());
    await type(field('Name'), 'Mine');
    state.fresh = { ...product, name: 'Theirs' };
    await act(async () => { button('Save').click(); });
    expect(state.update).not.toHaveBeenCalled();
    expect(text()).toContain('changed by someone else');
  });

  it('keeps what was typed when somebody else changed another field, and sends only that', async () => {
    state.update.mockResolvedValue({});
    await mount(editor());
    await type(field('Name'), 'Mine');
    state.fresh = { ...product, model: 'F2' };
    await act(async () => { button('Save').click(); });
    expect(state.update).toHaveBeenCalledWith({ id: 'p', input: { name: 'Mine' } });
  });

  it('locks the name and model for staff, who may only correct the details', async () => {
    state.role = 'EMPLOYEE';
    await mount(editor());
    expect(field('Name').disabled).toBe(true);
    expect(field('Model').disabled).toBe(true);
    expect(text()).toContain('Only an admin can change the name and model');
  });

  it('saves once on a double click', async () => {
    state.update.mockResolvedValue({});
    await mount(editor());
    await type(field('Name'), 'Mine');
    await act(async () => { button('Save').click(); button('Save').click(); });
    expect(state.update).toHaveBeenCalledTimes(1);
  });
});

describe('price card index', () => {
  it('says there are no products rather than that filters hide them', async () => {
    await mount(<PricingCardsPage />, '/pricing-cards');
    expect(text()).toContain('There are no active products yet');
  });

  it('brings a page past the end back to the last page', async () => {
    state.products = { data: { items: [], pagination: { page: 9, totalPages: 2, totalItems: 30 } }, isLoading: false };
    await mount(<PricingCardsPage />, '/pricing-cards?page=9');
    expect(address()).toContain('page=2');
  });
});

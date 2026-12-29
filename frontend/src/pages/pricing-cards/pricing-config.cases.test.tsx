// @vitest-environment jsdom
/** One small test per failure case on the price card configuration pages. */
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrandLogosPage, updateLogoInput } from './BrandLogosPage';
import { FeatureIconsPage } from './FeatureIconsPage';
import { mergeAssignments, PricingCardTemplateAssignmentsPage } from './PricingCardTemplateAssignmentsPage';
import { archiveWarning, mergeTyped, PricingCardTemplateEditorPage } from './PricingCardTemplateEditorPage';
import { PricingCardTemplatesPage } from './PricingCardTemplatesPage';
import { ShopProfileSettingsPage } from './ShopProfileSettingsPage';
import { imageFileProblem, ReadState, SafeImage } from '../../features/pricing-card/components/config-parts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({
  role: 'ADMIN',
  profile: {} as any,
  freshProfile: {} as any,
  templates: {} as any,
  icons: {} as any,
  logos: {} as any,
  save: vi.fn(),
  create: vi.fn(),
}));

vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u', role: state.role } }) }));
vi.mock('../../features/pricing-card/hooks/useShopProfile', () => ({
  useShopProfile: () => ({ data: state.profile, isLoading: false, isError: false, refetch: async () => ({ data: state.freshProfile, isError: false }) }),
  useUpdateShopProfile: () => ({ mutateAsync: state.save, isPending: false }),
  useUpdateShopProfileLogo: () => ({ mutateAsync: state.save, isPending: false }),
}));
vi.mock('../../features/pricing-card/hooks/usePricingCardTemplates', () => ({
  usePricingCardTemplates: () => state.templates,
  usePricingCardTemplate: () => ({ data: undefined, isLoading: false, isError: true, error: { response: { status: 404 } }, refetch: vi.fn() }),
  usePricingCardSpecCatalog: () => ({ data: [], isLoading: false }),
  useCreatePricingCardTemplate: () => ({ mutateAsync: state.create, isPending: false }),
  useUpdatePricingCardTemplate: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useArchivePricingCardTemplate: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('../../features/pricing-card/hooks/useFeatureIcons', () => ({
  useFeatureIcons: () => state.icons,
  useCreateFeatureIcon: () => ({ mutateAsync: state.create, isPending: false }),
  useUpdateFeatureIcon: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useArchiveFeatureIcon: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('../../features/pricing-card/hooks/useBrandLogos', () => ({
  useBrandLogos: () => state.logos,
  useCreateBrandLogo: () => ({ mutateAsync: state.create, isPending: false }),
  useUpdateBrandLogo: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useArchiveBrandLogo: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('../../features/products/hooks/useProducts', () => ({ useProductBrands: () => ({ data: [], isLoading: false }) }));
vi.mock('../../features/pricing/hooks/usePricingPresets', () => ({
  usePricingPresets: () => ({ data: { items: [{ productType: 'TV' }] }, isLoading: false }),
}));

const profile = {
  id: 'shop', name: 'Home Connect', tagline: null, hasLogo: false, logoDataUrl: null,
  currencyCode: 'USD', currencyDisplay: 'SYMBOL', defaultPricingCardTemplateId: null, categoryDefaultTemplates: {},
  defaultCardValidityDays: 30, snapshotPrintedCards: true, pricingCardRolloutMode: 'BOTH',
};

let root: Root;
let box: HTMLDivElement;
function Where() { const location = useLocation(); return <i data-address={location.pathname + location.search} />; }
const address = () => document.querySelector('[data-address]')?.getAttribute('data-address') ?? '';

async function mount(element: ReactElement, url = '/', path = '*') {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[url]}><Routes><Route path={path} element={<>{element}<Where /></>} /></Routes></MemoryRouter>);
  });
}
const text = () => document.body.textContent ?? '';
const button = (label: string) => [...document.querySelectorAll('button')].find((entry) => entry.textContent?.trim() === label)!;
const field = (label: string) => [...document.querySelectorAll('label')].find((entry) => entry.textContent?.includes(label))!.querySelector('input,textarea,select') as HTMLInputElement;
async function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!;
  await act(async () => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}
const click = (element: Element) => act(async () => { element.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  state.role = 'ADMIN';
  state.profile = profile;
  state.freshProfile = profile;
  state.templates = { data: [], isLoading: false };
  state.icons = { data: [], isLoading: false, refetch: vi.fn() };
  state.logos = { data: [], isLoading: false, refetch: vi.fn() };
  state.save.mockReset();
  state.create.mockReset();
});
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; });

describe('shared parts', () => {
  it('says a failed read with Retry, and never as an empty list', async () => {
    const refetch = vi.fn();
    await mount(<ReadState loading="Loading…" reads={[{ isError: true, error: new Error('offline'), refetch }]} />);
    expect(text()).toContain('Could not load');
    expect(text()).toContain('Check the connection');
    await click(button('Retry'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('says not allowed and gone in plain words, and loading while loading', async () => {
    await mount(<ReadState loading="Loading…" reads={[{ isError: true, error: { response: { status: 403, data: { error: { message: 'Admins only' } } } } }]} />);
    expect(text()).toContain('No access');
    expect(button('Retry')).toBeUndefined();
    await mount(<ReadState loading="Loading…" gone="It is gone." reads={[{ isError: true, error: { response: { status: 404 } } }]} />);
    expect(text()).toContain('It is gone.');
    await mount(<ReadState loading="Loading…" reads={[{ isLoading: true }]} />);
    expect(text()).toContain('Loading…');
  });

  it('refuses a wrong or oversized image before sending it', () => {
    const png = ['image/png'];
    expect(imageFileProblem(new File(['x'], 'a.pdf', { type: 'application/pdf' }), png)).toBe('Choose a PNG image.');
    expect(imageFileProblem(new File([new Uint8Array(513 * 1024)], 'a.png', { type: 'image/png' }), png)).toContain('512 KB');
  });

  it('says so when an image no longer loads', async () => {
    await mount(<SafeImage src="data:image/png;base64,bad" alt="logo" />);
    await act(async () => { document.querySelector('img')!.dispatchEvent(new Event('error')); });
    expect(text()).toContain('Image cannot be shown');
  });
});

describe('shop profile', () => {
  it('says a wrong entry beside the field and holds Save', async () => {
    await mount(<ShopProfileSettingsPage />);
    await type(field('Default valid-until days'), '');
    await type(field('Currency code'), 'US');
    expect(text()).toContain('Enter a whole number from 0 to 3650');
    expect(text()).toContain('3-letter currency code');
    expect(button('Save details').disabled).toBe(true);
  });

  it('does not overwrite what somebody else changed meanwhile', async () => {
    await mount(<ShopProfileSettingsPage />);
    await type(field('Shop name'), 'Mine');
    state.freshProfile = { ...profile, name: 'Theirs' };
    await click(button('Save details'));
    expect(state.save).not.toHaveBeenCalled();
    expect(text()).toContain('changed by someone else');
    expect(field('Shop name').value).toBe('Theirs');
  });

  it('saves once on a double click', async () => {
    let done = () => {};
    state.save.mockImplementation(() => new Promise<void>((resolve) => { done = resolve; }));
    await mount(<ShopProfileSettingsPage />);
    await type(field('Shop name'), 'Mine');
    await act(async () => { button('Save details').click(); button('Save details').click(); });
    await act(async () => done());
    expect(state.save).toHaveBeenCalledTimes(1);
  });

  it('shows the server reason when refused, and never says a lost save failed', async () => {
    state.save.mockRejectedValueOnce({ response: { status: 400, data: { error: { message: 'Template is archived' } } } });
    await mount(<ShopProfileSettingsPage />);
    await type(field('Shop name'), 'Mine');
    await click(button('Save details'));
    expect(text()).toContain('Template is archived');
    state.save.mockRejectedValueOnce(new Error('Network Error'));
    await click(button('Save details'));
    expect(text()).toContain('It may have been saved');
    expect(text()).not.toContain('Network Error');
  });
});

describe('feature icons', () => {
  it('says a wrong or taken code as it is typed', async () => {
    state.icons.data = [{ id: '1', code: 'qled', label: 'QLED', category: null, svg: '<svg></svg>', sortOrder: 0, isActive: true }];
    await mount(<FeatureIconsPage />);
    await type(field('Code'), 'qled');
    expect(text()).toContain('Another icon already uses this code');
    await type(field('Code'), 'a b');
    expect(text()).toContain('joined by hyphens');
    await type(field('SVG source'), 'hello');
    expect(text()).toContain('not SVG code');
  });

  it('says when the icon in the address no longer exists', async () => {
    await mount(<FeatureIconsPage />, '/?icon=missing');
    expect(text()).toContain('That icon no longer exists.');
    expect(text()).toContain('No icons yet');
  });
});

describe('brand logos', () => {
  it('sends the stored image back when only the name is edited', () => {
    expect(updateLogoInput(
      { displayName: 'LG ', canonicalName: '', dataBase64: '', mimeType: '', stored: 'data:image/webp;base64,AAA' },
      { canonicalName: 'lg', logoDataUrl: 'data:image/webp;base64,AAA', logoMimeType: 'image/webp' },
    )).toEqual({ displayName: 'LG', canonicalName: 'lg', dataBase64: 'AAA', mimeType: 'image/webp' });
  });

  it('asks for an image when a new logo has none', async () => {
    await mount(<BrandLogosPage />);
    await type(field('Display name'), 'TCL');
    expect(text()).toContain('Choose an image');
    expect(button('Create logo').disabled).toBe(true);
  });
});

describe('templates', () => {
  it('does not show a failed read as an empty gallery', async () => {
    state.templates = { data: undefined, isError: true, error: new Error('offline'), refetch: vi.fn() };
    await mount(<PricingCardTemplatesPage />);
    expect(text()).toContain('Could not load');
    expect(text()).not.toContain('No templates yet');
  });

  it('says a deleted template is gone, with a way back', async () => {
    await mount(<PricingCardTemplateEditorPage />, '/t/none', '/t/:templateId');
    expect(text()).toContain('This template no longer exists.');
    expect(text()).toContain('Back to templates');
  });

  it('shows a taken name beside the name and a wrong size beside the field', async () => {
    state.create.mockRejectedValue({ response: { status: 409, data: { error: { code: 'PRICING_CARD_TEMPLATE_CONFLICT' } } } });
    await mount(<PricingCardTemplateEditorPage />, '/t/new', '/t/:templateId');
    await type(field('Name'), 'Shelf');
    await click(button('Create template'));
    expect(text()).toContain('Another template already has this name');
    await type(field('Card width (mm)'), '5');
    expect(text()).toContain('Enter a number from 20 to 210');
    expect(button('Create template').disabled).toBe(true);
  });

  it('says what still uses a template before archiving it', () => {
    const message = archiveWarning('t', 'Shelf', { defaultPricingCardTemplateId: 't', categoryDefaultTemplates: { TV: 't', Fan: 't' } });
    expect(message).toContain('shop default');
    expect(message).toContain('2 product types');
  });

  it('keeps what was typed and takes the rest of a newer template', () => {
    expect(mergeTyped({ a: 1, c: { x: 9, y: 1 } }, { a: 1, c: { x: 1, y: 1 } }, { a: 2, c: { x: 1, y: 3 } }))
      .toEqual({ a: 2, c: { x: 9, y: 3 } });
  });
});

describe('template assignments', () => {
  it('keeps the other person’s assignments when saving mine', () => {
    expect(mergeAssignments({ TV: 'mine' }, {}, { Fan: 'theirs' })).toEqual({ Fan: 'theirs', TV: 'mine' });
  });

  it('keeps the search in the address and warns before leaving unsaved changes', async () => {
    state.templates = { data: [{ id: 't', name: 'Shelf' }], isLoading: false };
    await mount(<PricingCardTemplateAssignmentsPage />);
    await type(field('Search'), 'tv');
    expect(address()).toContain('q=tv');
    const select = document.querySelector('select[aria-label="Default template for TV"]') as HTMLSelectElement;
    await act(async () => { select.value = 't'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await click(button('Back'));
    expect(text()).toContain('Leave this page?');
  });
});

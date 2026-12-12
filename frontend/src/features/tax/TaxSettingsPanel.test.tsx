import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { taxSettingsApi, TaxSettingsPanel, type TaxSettings } from './TaxSettingsPanel';

const api = vi.hoisted(() => ({
  get: vi.fn(() => new Promise(() => undefined)),
  put: vi.fn(async () => ({ data: { data: { profiles: [], productsWithOwnProfile: 0 } } })),
  post: vi.fn(async () => ({ data: { data: { updated: 4 } } })),
}));
vi.mock('../../services/api', () => ({ api }));

const settings: TaxSettings = {
  profiles: [
    { id: 'p11', code: 'LB_STANDARD', name: 'Lebanon standard VAT', nameAr: 'الضريبة القياسية', ratePercent: '11.000', isDefault: true, effective: true, productCount: 4 },
    { id: 'p0', code: 'LB_ZERO', name: 'Zero-rated', nameAr: 'نسبة صفر', ratePercent: '0.000', isDefault: false, effective: true, productCount: 0 },
  ],
  productsWithOwnProfile: 4,
};
const render = (data?: TaxSettings) => {
  const client = new QueryClient();
  if (data) client.setQueryData(['tax-settings'], data);
  return renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter><TaxSettingsPanel /></MemoryRouter></QueryClientProvider>);
};

describe('default sales tax profile picker', () => {
  it('shows the bilingual not-registered note and lists every profile, LB_ZERO included', () => {
    const html = render(settings);
    expect(html).toContain('This shop is not VAT-registered: use 0%');
    expect(html).toContain('المحل غير مسجّل في الضريبة: استخدم 0%');
    expect(html).toContain('LB_ZERO');
    expect(html).toContain('LB_STANDARD');
    expect(html).toContain('Not zero-rated');
  });

  it('shows the product count before the bulk apply', () => {
    const html = render(settings);
    expect(html).toContain('4 active product(s) use their own profile');
    expect(html).toContain('Above 0%: LB_STANDARD (4)');
    expect(html).toContain('Set all products to the default profile');
  });

  it('hides the bulk apply when every product follows the default', () => {
    const html = render({ profiles: settings.profiles.map(profile => ({ ...profile, isDefault: profile.code === 'LB_ZERO', productCount: 0 })), productsWithOwnProfile: 0 });
    expect(html).toContain('Every product follows the default');
    expect(html).not.toContain('Set all products to the default profile');
    expect(html).not.toContain('Not zero-rated');
  });

  it('sends the picked profile and the confirmed count, with no password', async () => {
    await taxSettingsApi.setDefault('p0');
    expect(api.put).toHaveBeenCalledWith('/admin/tax-settings/default', { taxProfileId: 'p0' });
    expect((await taxSettingsApi.applyDefault(4)).updated).toBe(4);
    expect(api.post).toHaveBeenCalledWith('/admin/tax-settings/products/apply-default', { expectedCount: 4 });
  });
});

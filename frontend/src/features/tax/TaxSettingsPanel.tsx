import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { api } from '../../services/api';

export interface TaxProfileOption {
  id: string; code: string; name: string; nameAr: string | null; ratePercent: string;
  isDefault: boolean; effective: boolean; productCount: number;
}
export interface TaxSettings { profiles: TaxProfileOption[]; productsWithOwnProfile: number }

export const taxSettingsApi = {
  async get(): Promise<TaxSettings> {
    return (await api.get<{ data: TaxSettings }>('/admin/tax-settings')).data.data;
  },
  async setDefault(taxProfileId: string): Promise<TaxSettings> {
    return (await api.put<{ data: TaxSettings }>('/admin/tax-settings/default', { taxProfileId })).data.data;
  },
  async applyDefault(expectedCount: number): Promise<{ updated: number }> {
    return (await api.post<{ data: { updated: number } }>('/admin/tax-settings/products/apply-default', { expectedCount })).data.data;
  },
};

const errorText = (error: unknown) =>
  (error as { response?: { data?: { error?: { message?: string }; message?: string } } })?.response?.data?.error?.message
  ?? (error as { response?: { data?: { message?: string } } })?.response?.data?.message
  ?? 'Could not save / تعذّر الحفظ';
const isZeroRate = (rate: string) => /^0(?:\.0+)?$/.test(rate);
const label = (profile: TaxProfileOption) =>
  `${profile.name}${profile.nameAr ? ` / ${profile.nameAr}` : ''} — ${Number(profile.ratePercent)}% (${profile.code})`;

/** Admin-only: the default sales tax profile, and a one-click reset of product-level profiles. */
export const TaxSettingsPanel: React.FC = () => {
  const client = useQueryClient();
  const location = useLocation();
  const ref = useRef<HTMLElement>(null);
  const settings = useQuery({ queryKey: ['tax-settings'], queryFn: taxSettingsApi.get, retry: false });
  const [choice, setChoice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const refresh = () => Promise.all([client.invalidateQueries({ queryKey: ['tax-settings'] }), client.invalidateQueries({ queryKey: ['accounting'] })]);
  const setDefault = useMutation({ mutationFn: taxSettingsApi.setDefault, onSuccess: refresh });
  const applyDefault = useMutation({ mutationFn: taxSettingsApi.applyDefault, onSuccess: () => { setConfirming(false); return refresh(); } });

  useEffect(() => {
    if (new URLSearchParams(location.search).get('section') === 'tax') ref.current?.scrollIntoView({ block: 'start' });
  }, [location.search, settings.isSuccess]);

  const profiles = settings.data?.profiles ?? [];
  const current = profiles.find(profile => profile.isDefault);
  const selected = choice || current?.id || '';
  const taxedInUse = profiles.filter(profile => !isZeroRate(profile.ratePercent) && profile.productCount > 0);
  const ownCount = settings.data?.productsWithOwnProfile ?? 0;

  return (
    <section ref={ref} id="tax-settings" aria-labelledby="tax-settings-title" className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
      <h2 id="tax-settings-title" className="text-lg font-semibold text-slate-900">Sales tax / ضريبة المبيعات</h2>
      <p className="mt-1 text-sm text-slate-500">
        New sales use the default profile unless a product has its own. Sales already saved keep the tax they were saved with.
        {' '}/ <span dir="rtl">المبيعات الجديدة تستخدم الملف الافتراضي، والمبيعات المحفوظة تبقى كما هي.</span>
      </p>
      <p role="note" className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
        This shop is not VAT-registered: use 0% / <span dir="rtl">المحل غير مسجّل في الضريبة: استخدم 0%</span>
      </p>

      {settings.isLoading && <p className="mt-4 text-sm text-slate-500">Loading… / جارٍ التحميل…</p>}
      {settings.isError && <p role="alert" className="mt-4 text-sm text-red-700">{errorText(settings.error)}</p>}

      {settings.data && (
        <div className="mt-5 space-y-5">
          {profiles.length === 0 ? (
            <p className="text-sm text-slate-600">No tax profiles exist yet. / لا توجد ملفات ضريبية بعد.</p>
          ) : (
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(event) => { event.preventDefault(); if (selected && selected !== current?.id) setDefault.mutate(selected, { onSuccess: () => setChoice('') }); }}
            >
              <label className="min-w-72 flex-1 text-sm font-medium text-slate-700">
                Default sales tax profile / الملف الضريبي الافتراضي
                <select
                  value={selected}
                  onChange={(event) => setChoice(event.target.value)}
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2"
                >
                  {!current && <option value="">Choose a profile / اختر ملفاً</option>}
                  {profiles.map(profile => (
                    <option key={profile.id} value={profile.id} disabled={!profile.effective}>
                      {label(profile)}{profile.effective ? '' : ' — not in effect / غير سارٍ'}
                    </option>
                  ))}
                </select>
              </label>
              <Button type="submit" disabled={!selected || selected === current?.id} isLoading={setDefault.isPending}>
                Save default / حفظ الافتراضي
              </Button>
            </form>
          )}
          {current && (
            <p className="text-sm text-slate-700">
              Current default / الافتراضي الحالي: <strong>{label(current)}</strong>
              {!isZeroRate(current.ratePercent) && <span className="ms-2 font-semibold text-red-700">Not zero-rated / ليس بنسبة 0%</span>}
            </p>
          )}
          {setDefault.isError && <p role="alert" className="text-sm text-red-700">{errorText(setDefault.error)}</p>}

          <div className="border-t border-slate-200 pt-5">
            <h3 className="text-sm font-semibold text-slate-900">Products with their own profile / منتجات لها ملف خاص</h3>
            <p className="mt-1 text-sm text-slate-600">
              {ownCount === 0
                ? 'Every product follows the default. / كل المنتجات تتبع الافتراضي.'
                : `${ownCount} active product(s) use their own profile instead of the default. / ${ownCount} منتج يستخدم ملفاً خاصاً.`}
              {taxedInUse.length > 0 && ` Above 0%: ${taxedInUse.map(profile => `${profile.code} (${profile.productCount})`).join(', ')}.`}
            </p>
            {ownCount > 0 && (!confirming ? (
              <Button className="mt-3" variant="secondary" onClick={() => setConfirming(true)}>
                Set all products to the default profile / ضبط كل المنتجات على الافتراضي
              </Button>
            ) : (
              <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-brand-200 bg-brand-50 p-3">
                <span className="text-sm font-medium text-brand-900">
                  Change {ownCount} product(s) to follow the default? Saved sales are not changed. / تغيير {ownCount} منتج ليتبع الافتراضي؟
                </span>
                <Button isLoading={applyDefault.isPending} onClick={() => applyDefault.mutate(ownCount)}>Confirm {ownCount} / تأكيد</Button>
                <Button variant="ghost" onClick={() => setConfirming(false)}>Cancel / إلغاء</Button>
              </div>
            ))}
            {applyDefault.data && <p role="status" className="mt-3 text-sm font-medium text-emerald-700">{applyDefault.data.updated} product(s) now follow the default. / تم التحديث.</p>}
            {applyDefault.isError && <p role="alert" className="mt-3 text-sm text-red-700">{errorText(applyDefault.error)}</p>}
          </div>
        </div>
      )}
    </section>
  );
};

import { AuthContext } from '../../context/AuthContext';
import { Button, Modal } from '../../components/ui';
import { useCreateBrandLogo, useBrandLogos } from '../../features/pricing-card/hooks/useBrandLogos';
import type { BrandLogoInput } from '../../features/pricing-card/types/pricing-card.types';
import React, { useState } from 'react';
import { ArrowLeft, Tags } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useProductBrands } from '../../features/products/hooks/useProducts';
import type { ProductBrandSummary } from '../../features/products/types/product.types';
import { BrandFixDialog } from '../../features/products/components/BrandFixDialog';

export const BrandsPage: React.FC = () => {
  const admin = React.useContext(AuthContext)?.user?.role === 'ADMIN';
  const [adding, setAdding] = useState(false);
  const brands = useProductBrands();
  const [fixingBrand, setFixingBrand] = useState<ProductBrandSummary | null>(null);

  return <div className="space-y-5">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <div className="flex items-center gap-3"><Tags className="h-7 w-7 text-brand-600" /><h1 className="text-2xl font-bold text-slate-900">Brands / الماركات</h1></div>
        <p className="mt-1 text-sm text-slate-500">Review and standardize brand spellings used by products / مراجعة وتوحيد تهجئات الماركات المستخدمة في المنتجات.</p>
      </div>
      {admin && <Button className="sm:ml-auto" onClick={() => setAdding(true)}>Add brand</Button>}
      <Link to="/products"  className="inline-flex items-center gap-2 self-start rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"><ArrowLeft className="h-4 w-4" />Products / المنتجات</Link>
    </header>

    {brands.isLoading && <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-slate-500">Loading brands / جارٍ تحميل الماركات…</div>}
    {brands.isError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">Unable to load brands / تعذر تحميل الماركات.</div>}
    {brands.data && <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-100 text-xs text-slate-700 font-semibold">
            <tr><th className="px-4 py-3">Canonical brand / الماركة</th><th className="px-4 py-3">Products / المنتجات</th><th className="px-4 py-3">Spellings / التهجئات</th><th className="px-4 py-3">Variants / الأشكال</th><th className="px-4 py-3"><span className="sr-only">Actions / الإجراءات</span></th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {brands.data.map((brand) => <tr key={brand.canonical} className={brand.spellings.length > 1 ? 'bg-amber-50/50' : ''}>
              <td className="px-4 py-3 font-semibold"><Link dir="auto" className="text-brand-700 hover:underline" to={`/products?brand=${encodeURIComponent(brand.canonical)}`}>{brand.canonical}</Link></td>
              <td className="px-4 py-3 tabular-nums text-slate-700">{brand.productCount}</td>
              <td className="px-4 py-3"><span className={brand.spellings.length > 1 ? 'rounded-full bg-amber-100 px-2 py-1 font-semibold text-amber-800' : 'text-slate-600'}>{brand.spellings.length} {brand.spellings.length === 1 ? 'spelling' : 'spellings'}</span></td>
              <td className="px-4 py-3 text-slate-600">{brand.spellings.length > 1 ? <span dir="auto">{brand.spellings.join(' · ')}</span> : <span className="text-slate-400">—</span>}</td>
              <td className="px-4 py-3 text-right">{brand.spellings.length > 1 && <button type="button" onClick={() => setFixingBrand(brand)} className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-50">Fix spellings / توحيد التهجئة</button>}</td>
            </tr>)}
            {brands.data.length === 0 && <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-500">No brands found / لا توجد ماركات.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>}
    {adding && <AddBrand brands={brands.data ?? []} close={() => setAdding(false)} />}
    {fixingBrand && <BrandFixDialog brand={fixingBrand} open onClose={() => setFixingBrand(null)} />}
  </div>;
};

function AddBrand({ brands, close }: { brands: ProductBrandSummary[]; close: () => void }) {
  const create = useCreateBrandLogo();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const key = (s: string) => s.toLowerCase().replace(/\s/g, '');
  const logos = useBrandLogos(false);
  const archived = logos.data?.find(logo => !logo.isActive && [logo.canonicalName, logo.displayName].some(value => key(value) === key(name)));
  const existing = !archived && brands.find(b => key(b.canonical) === key(name));
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get('logo') as File;
    const displayName = name.trim();
    if (!displayName || existing || create.isPending) return;
    if (!archived && file.size > 512 * 1024) return setError('Choose a logo of 512 KB or smaller.');
    try {
      if (archived) await create.mutateAsync({ displayName: archived.displayName, restoreArchived: true });
      else if (file.size) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        let data = '';
        for (const byte of bytes) data += String.fromCharCode(byte);
        await create.mutateAsync({ displayName, dataBase64: btoa(data), mimeType: file.type as BrandLogoInput['mimeType'] });
      } else await create.mutateAsync({ displayName });
      close();
    } catch (cause) {
      setError((cause as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error?.message ?? 'Unable to add brand');
    }
  };
  return <Modal isOpen title="Add brand" onClose={() => !create.isPending && close()}>
    <form className="space-y-4" onSubmit={submit}>
      <label className="block text-sm font-medium">Brand name
        <input required maxLength={120} className="mt-1 w-full rounded-lg border p-2" value={name} onChange={e => { setName(e.target.value); setError(''); }} />
      </label>
      <label className="block text-sm font-medium">Logo (optional)
        <input type="file" disabled={!!archived} name="logo" accept="image/png,image/jpeg,image/webp,image/gif" className="mt-2 block" />
      </label>
      {archived && <p>Restore {archived.displayName} with its existing logo.</p>}
      {(existing || error) && <p role="alert" className="text-red-700">{existing ? 'Brand already exists: ' + existing.canonical : error}</p>}
      <Button type="submit" disabled={!name.trim() || !!existing} isLoading={create.isPending}>{archived ? 'Restore brand' : 'Save brand'}</Button>
    </form>
  </Modal>;
}

import { AuthContext } from '../../context/AuthContext';
import {
  Badge, FormDialog, FormField, FormSection, Input, PageHeader, Pagination, Table, titleColumn, TablePanel, TableToolbar,
  buttonClasses, downloadCsv, sortRows, toCsv, useListQuery,
  type Column, type ExportColumn, type RowMenuItem,
} from '../../components/ui';
import { useCreateBrandLogo, useBrandLogos } from '../../features/pricing-card/hooks/useBrandLogos';
import type { BrandLogoInput } from '../../features/pricing-card/types/pricing-card.types';
import React, { useState } from 'react';
import { FileSpreadsheet, Package, SpellCheck } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useProductBrands } from '../../features/products/hooks/useProducts';
import type { ProductBrandSummary } from '../../features/products/types/product.types';
import { BrandFixDialog } from '../../features/products/components/BrandFixDialog';

const SORTS = [
  { value: 'name:asc', label: 'Name A–Z' },
  { value: 'name:desc', label: 'Name Z–A' },
  { value: 'products:desc', label: 'Most products' },
  { value: 'products:asc', label: 'Fewest products' },
];

const productsOfBrand = (brand: ProductBrandSummary) => `/products?brand=${encodeURIComponent(brand.canonical)}`;

/** A row's menu. Fixing is offered only where one brand is stored under more than one spelling. */
export function brandActions(brand: ProductBrandSummary, navigate: (to: string) => void, fix: () => void): RowMenuItem[] {
  return [
    { label: 'View products', icon: Package, onSelect: () => navigate(productsOfBrand(brand)) },
    ...(brand.spellings.length > 1 ? [{ label: 'Fix spellings', icon: SpellCheck, onSelect: fix }] : []),
  ];
}

/** Search narrows the rows only: every brand keeps its own count and spellings. */
export function brandRows(brands: ProductBrandSummary[], search: string, sort: string, direction: 'asc' | 'desc') {
  const wanted = search.trim().toLocaleLowerCase();
  const matches = brands.filter((brand) => !wanted
    || [brand.canonical, ...brand.spellings].some((name) => name.toLocaleLowerCase().includes(wanted)));
  return sortRows(
    matches,
    (a, b) => (sort === 'products' ? a.productCount - b.productCount : a.canonical.localeCompare(b.canonical, 'en')),
    (brand) => brand.canonical,
    direction,
  );
}

export const BrandsPage: React.FC = () => {
  const user = React.useContext(AuthContext)?.user;
  const admin = user?.role === 'ADMIN';
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const brands = useProductBrands();
  const [fixingBrand, setFixingBrand] = useState<ProductBrandSummary | null>(null);
  const list = useListQuery({ listKey: 'brands', userId: user?.id, defaults: { sort: 'name' } });
  const { search, sort, direction, page, pageSize } = list.query;
  const rows = brandRows(brands.data ?? [], search, sort, direction);
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  list.clampPage(brands.data ? totalPages : undefined);

  const columns: Column<ProductBrandSummary>[] = [
    titleColumn({ header: 'Brand / الماركة', text: (brand) => brand.canonical, name: (brand) => <Link dir="auto" className="font-semibold text-slate-900 hover:text-brand-700 hover:underline" to={productsOfBrand(brand)}>{brand.canonical}</Link> }),
    { header: 'Products / المنتجات', accessor: 'productCount', className: 'tabular-nums' },
    { header: 'Spellings / التهجئات', accessor: (brand) => <Badge tone={brand.spellings.length > 1 ? 'warning' : 'neutral'}><bdi dir="ltr">{brand.spellings.length} {brand.spellings.length === 1 ? 'spelling' : 'spellings'}</bdi></Badge> },
    { header: 'Variants / الأشكال', accessor: (brand) => brand.spellings.length > 1 ? <span dir="auto">{brand.spellings.join(' · ')}</span> : <span className="text-slate-400">—</span>, className: 'text-slate-600' },
  ];

  const exportList = () => {
    const exported: ExportColumn<ProductBrandSummary>[] = [
      { header: 'Brand', value: (brand) => brand.canonical },
      { header: 'Products', value: (brand) => brand.productCount },
      { header: 'Spellings', value: (brand) => brand.spellings.length },
      { header: 'Variants', value: (brand) => brand.spellings.join(' · ') },
    ];
    downloadCsv(`brands-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(exported, rows));
  };

  return <div className="space-y-5">
    <PageHeader
      title="Brands / الماركات"
      description="Review and standardize brand spellings used by products / مراجعة وتوحيد تهجئات الماركات المستخدمة في المنتجات."
      actions={<Link to="/products" className={buttonClasses('secondary')}><Package aria-hidden="true" className="h-4 w-4" />Products / المنتجات</Link>}
      print
      exports={brands.data?.length ? [{ label: 'Export CSV (Excel)', icon: FileSpreadsheet, onSelect: exportList }] : undefined}
      addNew={admin ? { label: 'Add brand', onClick: () => setAdding(true) } : undefined}
    />

    {brands.isLoading && <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-slate-500">Loading brands / جارٍ تحميل الماركات…</div>}
    {brands.isError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">Unable to load brands / تعذر تحميل الماركات.</div>}
    {brands.data && <TablePanel
      toolbar={<TableToolbar
        search={{ value: search, onChange: (value) => list.update({ search: value }), label: 'Search brands', placeholder: 'Search / بحث' }}
        sort={{ value: `${sort}:${direction}`, options: SORTS, onChange: (value) => {
          const [nextSort, nextDirection] = value.split(':');
          list.update({ sort: nextSort, direction: nextDirection as 'asc' | 'desc' });
        } }}
        onRefresh={() => { void brands.refetch(); }}
      />}
      footer={rows.length ? <Pagination currentPage={page} totalPages={totalPages} onPageChange={list.setPage} pageSize={pageSize} onPageSizeChange={(size) => list.update({ pageSize: size })} /> : undefined}
    >
      <Table
        framed={false}
        data={rows.slice((page - 1) * pageSize, page * pageSize)}
        columns={columns}
        keyExtractor={(brand) => brand.canonical}
        rowActions={(brand) => brandActions(brand, navigate, () => setFixingBrand(brand))}
        rowActionsLabel={(brand) => 'Actions for ' + brand.canonical}
        emptyState={<p className="p-10 text-center text-sm text-slate-500">{brands.data.length ? 'No brands match your search / لا توجد نتائج.' : 'No brands found / لا توجد ماركات.'}</p>}
      />
    </TablePanel>}
    {adding && <AddBrand brands={brands.data ?? []} close={() => setAdding(false)} />}
    {fixingBrand && <BrandFixDialog brand={fixingBrand} open onClose={() => setFixingBrand(null)} />}
  </div>;
};

function AddBrand({ brands, close }: { brands: ProductBrandSummary[]; close: () => void }) {
  const create = useCreateBrandLogo();
  const [name, setName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const key = (s: string) => s.toLowerCase().replace(/\s/g, '');
  const logos = useBrandLogos(false);
  const archived = logos.data?.find(logo => !logo.isActive && [logo.canonicalName, logo.displayName].some(value => key(value) === key(name)));
  const existing = !archived && brands.find(b => key(b.canonical) === key(name));
  const submit = async () => {
    const displayName = name.trim();
    if (!archived && file && file.size > 512 * 1024) throw new Error('Choose a logo of 512 KB or smaller.');
    try {
      if (archived) await create.mutateAsync({ displayName: archived.displayName, restoreArchived: true });
      else if (file?.size) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        let data = '';
        for (const byte of bytes) data += String.fromCharCode(byte);
        await create.mutateAsync({ displayName, dataBase64: btoa(data), mimeType: file.type as BrandLogoInput['mimeType'] });
      } else await create.mutateAsync({ displayName });
    } catch (cause) {
      throw new Error((cause as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error?.message ?? 'Unable to add brand');
    }
  };
  return <FormDialog
    isOpen
    title="Add brand"
    submitLabel={archived ? 'Restore brand' : 'Save brand'}
    submitDisabled={!name.trim() || !!existing}
    onClose={close}
    onSubmit={submit}
  >
    <FormSection title="Brand details">
      <FormField label="Brand name" required wide>
        {(field) => <Input {...field} required dir="auto" maxLength={120} value={name} onChange={e => setName(e.target.value)} />}
      </FormField>
      <FormField label="Logo (optional)" wide>
        {(field) => <input {...field} type="file" disabled={!!archived} accept="image/png,image/jpeg,image/webp,image/gif" className="block text-sm" onChange={e => setFile(e.target.files?.[0] ?? null)} />}
      </FormField>
    </FormSection>
    {archived && <p className="text-sm">Restore {archived.displayName} with its existing logo.</p>}
    {existing && <p role="alert" className="text-sm text-red-700">Brand already exists: {existing.canonical}</p>}
  </FormDialog>;
}

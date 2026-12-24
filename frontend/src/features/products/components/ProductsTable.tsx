import React, { useEffect, useRef } from 'react';
import { TriangleAlert } from 'lucide-react';
import { isLongTitle } from '../../../components/ui';
import { formatMoney } from '../../customer-financial/utils/financial-format';
import { Product } from '../types/product.types';
import { ProductIdentity, ProductNotInInventoryChip } from './ProductIdentity';
import { ProductImageView } from './ProductImageView';
import { ProductMobileCard } from './ProductMobileCard';
import { ProductOverflowMenu } from './ProductOverflowMenu';
import { ProductStatusBadge } from './ProductStatusBadge';
import { ProductBalances, ProductStockBadge } from './ProductStockBadge';

interface ProductsTableProps {
  products: Product[];
  selectedIds: Set<string>;
  canAdmin: boolean;
  onSelect: (id: string, selected: boolean) => void;
  onSelectAll: (selected: boolean) => void;
  onView: (product: Product) => void;
  onEdit: (product: Product) => void;
  onInventory?: (product: Product) => void;
  onArchive: (product: Product) => void;
  onRestore: (product: Product) => void;
  /** Column names the user switched off. */
  hiddenColumns?: string[];
}

/** The columns the toolbar can switch off; Cost is offered to admins only. */
export const productTableColumns = (canAdmin: boolean): string[] =>
  ['Code', 'Stock', 'Cash Price', 'Installment', ...(canAdmin ? ['Cost'] : [])];

export const ProductsTable: React.FC<ProductsTableProps> = ({
  products, selectedIds, canAdmin, onSelect, onSelectAll, onView, onEdit, onInventory = onView, onArchive, onRestore, hiddenColumns = [],
}) => {
  const shown = (name: string) => !hiddenColumns.includes(name);
  const dataColumns = 1 + productTableColumns(canAdmin).filter(shown).length;
  return (
  <>
    <div className="data-table-wrap hidden overflow-x-auto lg:block print:block">
      <table className={`w-full table-fixed text-start text-sm text-slate-700 print:table-auto print:min-w-0 ${canAdmin ? 'min-w-[920px]' : 'min-w-[840px]'}`}>
        <colgroup>
          <col className="w-10 print:hidden" />
          {shown('Code') && <col className="w-[104px]" />}
          <col />
          {shown('Stock') && <col className="w-[210px]" />}
          {shown('Cash Price') && <col className="w-[110px]" />}
          {shown('Installment') && <col className="w-[104px]" />}
          {canAdmin && shown('Cost') && <col className="w-20" />}
          <col className="w-[72px] print:hidden" />
        </colgroup>
        <thead className="border-b border-slate-200 text-sm font-semibold text-slate-800">
          <tr>
            <th scope="col" className="px-3 py-3 print:hidden">
              <SelectAllCheckbox products={products} selectedIds={selectedIds} onSelectAll={onSelectAll} />
            </th>
            {shown('Code') && <ColumnHeading label="Code" />}
            <ColumnHeading label="Product" />
            {shown('Stock') && <ColumnHeading label="Stock" />}
            {shown('Cash Price') && <ColumnHeading label="Cash Price" align="end" />}
            {shown('Installment') && <ColumnHeading label="Installment" align="end" />}
            {canAdmin && shown('Cost') && <ColumnHeading label="Cost" align="end" />}
            <th scope="col" className="no-print sticky end-0 bg-white px-3 py-3 text-end">Action</th>
          </tr>
        </thead>
          {products.map((product) => {
            const selected = selectedIds.has(product.id);
            const rowBg = selected
              ? 'bg-brand-50 group-hover:bg-brand-50'
              : product.isActive ? 'bg-white group-hover:bg-slate-50' : 'bg-slate-50 group-hover:bg-slate-100';

            // A long name takes the full width; the figures sit on the line under it.
            const long = isLongTitle(product.name);
            const selectCell = (
                <td rowSpan={long ? 2 : undefined} className="px-3 py-3 align-top print:hidden">
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={(event) => onSelect(product.id, event.target.checked)}
                    aria-label={`Select ${product.name}`}
                    className="mt-1 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                </td>
            );
            const actionCell = (
                <td rowSpan={long ? 2 : undefined} className={`no-print sticky end-0 px-3 py-2.5 text-end align-top ${rowBg}`}>
                  <ProductOverflowMenu
                    compact
                    product={product}
                    canAdmin={canAdmin}
                    onView={() => onView(product)}
                    onEdit={() => onEdit(product)}
                    onInventory={() => onInventory(product)}
                    onArchive={() => onArchive(product)}
                    onRestore={() => onRestore(product)}
                  />
                </td>
            );
            const muted = product.isActive ? '' : 'text-slate-500';

            return (
              <tbody key={product.id} className={`group border-b border-slate-200/70 last:border-0 ${rowBg} ${muted}`}>
              {long && (
                <tr className="print:break-after-avoid">
                  {selectCell}
                  <td colSpan={dataColumns} className="px-3 pt-3">
                    <button type="button" onClick={() => onView(product)} dir="auto" className="user-text block max-w-full break-words text-start font-semibold leading-snug text-slate-900 hover:text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50">{product.name}</button>
                  </td>
                  {actionCell}
                </tr>
              )}
              <tr>
                {!long && selectCell}

                {shown('Code') && (
                  <td className="whitespace-nowrap px-3 py-3 align-top">
                    <bdi dir="ltr" className="text-xs tabular-nums text-slate-500">{product.sku}</bdi>
                  </td>
                )}

                <td className="px-3 py-3 align-top">
                  <div className="flex min-w-0 items-start gap-3">
                    <button type="button" onClick={() => onView(product)} aria-label={`Open ${product.name} details`} title={`Open ${product.name} details`} className="h-10 w-10 shrink-0 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-500 print:hidden"><ProductImageView productId={product.id} image={product.image} alt={product.name} className="h-10 w-10 rounded-md border border-slate-200" /></button>
                    <div className="min-w-0 flex-1">
                      <ProductIdentity product={product} onView={() => onView(product)} nameAbove={long} />
                      {(!product.isActive || product.notInInventory) && <div className="mt-1 flex flex-wrap items-center gap-1.5">{!product.isActive && <ProductStatusBadge isActive={false} />}<ProductNotInInventoryChip product={product} short /></div>}
                    </div>
                  </div>
                </td>

                {shown('Stock') && (
                  <td className="px-3 py-3 align-top">
                    <div className="flex flex-col items-start gap-1">
                      <ProductBalances product={product} lead={<ProductStockBadge status={product.stockStatus} />} />
                    </div>
                  </td>
                )}

                {shown('Cash Price') && (
                  <td className="whitespace-nowrap px-3 py-3 text-end align-top">
                    <CashPriceCell product={product} />
                  </td>
                )}

                {shown('Installment') && (
                  <td className="px-3 py-3 text-end align-top">
                    <InstallmentCell product={product} />
                  </td>
                )}

                {canAdmin && shown('Cost') && (
                  <td className="whitespace-nowrap px-3 py-3 text-end align-top">
                    <Money value={product.pricing?.costPrice ?? undefined} className="text-slate-600" />
                  </td>
                )}

                {!long && actionCell}
              </tr>
              </tbody>
            );
          })}
      </table>
    </div>

    <div className="space-y-3 lg:hidden print:hidden">
      {products.map((product) => (
        <ProductMobileCard
          key={product.id}
          product={product}
          selected={selectedIds.has(product.id)}
          canAdmin={canAdmin}
          onSelect={(value) => onSelect(product.id, value)}
          onView={() => onView(product)}
          onEdit={() => onEdit(product)}
          onInventory={() => onInventory(product)}
          onArchive={() => onArchive(product)}
          onRestore={() => onRestore(product)}
        />
      ))}
    </div>
  </>
  );
};

const SelectAllCheckbox: React.FC<{
  products: Product[];
  selectedIds: Set<string>;
  onSelectAll: (selected: boolean) => void;
}> = ({ products, selectedIds, onSelectAll }) => {
  const ref = useRef<HTMLInputElement>(null);
  const selectedCount = products.filter((product) => selectedIds.has(product.id)).length;
  const allSelected = products.length > 0 && selectedCount === products.length;

  useEffect(() => {
    if (ref.current) ref.current.indeterminate = selectedCount > 0 && !allSelected;
  }, [selectedCount, allSelected]);

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={allSelected}
      onChange={(event) => onSelectAll(event.target.checked)}
      aria-label="Select all products on this page"
      className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
    />
  );
};

/**
 * The formula used to sit in its own column, pushing the table past a
 * horizontal scroll while saying nothing the price cell could not carry. As a
 * caption under the figure it explains that figure, which is what it was
 * always for, and gives the identity column its width back.
 */
const PricingFormulaCaption: React.FC<{ product: Product }> = ({ product }) => {
  const pricing = product.pricing;
  const archivedPreset = pricing?.pricingAvailable && pricing.warnings.includes('PRESET_ARCHIVED');
  const mode = pricing?.mode ?? (pricing?.useCustomPricing ? 'CUSTOM' : pricing?.presetName ? 'PRESET' : product.price ? 'MANUAL' : 'NONE');

  if (mode === 'NONE') return null;
  return (
    <span className="mt-1 flex items-center justify-end gap-1.5">
      {mode === 'CUSTOM' && <Chip tone="blue">Custom</Chip>}
      {mode === 'MANUAL' && <Chip tone="amber">Manual</Chip>}
      {mode === 'PRESET' && <Chip>{pricing?.presetName ?? 'Preset'}</Chip>}
      {archivedPreset && (
        <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-label="Archived preset" />
      )}
    </span>
  );
};

const CashPriceCell: React.FC<{ product: Product }> = ({ product }) => {
  const pricing = product.pricing;

  if (pricing?.pricingAvailable) {
    const manualDiffers = product.price != null && product.price !== pricing.cashPrice;
    return (
      <>
        <Money value={pricing.cashPrice} className="text-[15px] font-bold text-brand-700" />
        {manualDiffers && (
          <span className="mt-0.5 block text-[11px] text-amber-600" title="Manual price differs from calculated price">
            manual <span dir="ltr" className="tabular-nums">{formatMoney(product.price as string)}</span>
          </span>
        )}
        <PricingFormulaCaption product={product} />
      </>
    );
  }

  if (product.price) {
    // Quick orders charge netPrice (price less discount), so that is the main figure.
    const discounted = product.netPrice != null && product.netPrice !== product.price;
    return (
      <>
        <Money value={product.netPrice ?? product.price} className="font-semibold text-slate-700" />
        {discounted && <span dir="ltr" className="mt-0.5 block text-[11px] tabular-nums text-slate-400 line-through" title="List price before discount">{formatMoney(product.price)}</span>}
        <PricingFormulaCaption product={product} />
      </>
    );
  }

  return <Empty title="No pricing configured" />;
};

const InstallmentCell: React.FC<{ product: Product }> = ({ product }) => {
  const pricing = product.pricing;
  if (!pricing?.pricingAvailable || !pricing.installmentPrice) {
    return <Empty title="No installment preview" />;
  }

  return (
    <>
      <Money value={pricing.installmentPrice} className="font-semibold text-slate-900" />
      {pricing.downPayment && pricing.monthlyPayment && (
        <span
          dir="ltr"
          className="mt-0.5 block text-[11px] tabular-nums text-slate-500"
          title="Down payment + monthly installments"
        >
          {formatMoney(pricing.downPayment)}
          {pricing.installmentMonths ? ` + ${pricing.installmentMonths} × ${formatMoney(pricing.monthlyPayment)}` : ''}
        </span>
      )}
    </>
  );
};

const Money: React.FC<{ value?: string; className?: string }> = ({ value, className = '' }) => (
  value
    ? <span dir="ltr" className={`block tabular-nums ${className}`}>{formatMoney(value)}</span>
    : <Empty />
);

const Empty: React.FC<{ title?: string }> = ({ title }) => (
  <span className="block text-slate-300" title={title}>—</span>
);

const Chip: React.FC<{ children: React.ReactNode; tone?: 'slate' | 'blue' | 'amber' }> = ({ children, tone = 'slate' }) => (
  <span
    dir="auto"
    className={`inline-block max-w-44 truncate align-middle rounded px-2 py-0.5 text-[11px] font-medium ${
      tone === 'blue' ? 'bg-blue-50 text-blue-700' : tone === 'amber' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600'
    }`}
  >
    {children}
  </span>
);

const ColumnHeading: React.FC<{ label: string; align?: 'start' | 'end' }> = ({ label, align = 'start' }) => (
  <th scope="col" className={`whitespace-nowrap px-3 py-3 ${align === 'end' ? 'text-end' : 'text-start'}`}>{label}</th>
);

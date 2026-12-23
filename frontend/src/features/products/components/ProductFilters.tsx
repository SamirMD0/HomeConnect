import React from 'react';
import { RotateCcw } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Select } from '../../../components/ui/Select';
import { TableToolbar, type TableToolbarProps } from '../../../components/ui/TableToolbar';
import {
  ProductBrandSummary,
  ProductFilterPatch,
  ProductFilters as ProductFilterValues,
  ProductSortBy,
  ProductSortOrder,
  ProductStockFilter,
} from '../types/product.types';
import { productLabelsEn as productLabels } from '../../../shared/labels/english-labels';
import { CategorySelect } from '../../categories/CategorySelect';
import type { Category } from '../../categories/categories';

export interface ProductFiltersProps {
  filters: ProductFilterValues;
  search: string;
  onSearchChange: (value: string) => void;
  onChange: (patch: ProductFilterPatch) => void;
  onSearchSubmit: () => void;
  onReset: () => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  brands?: ProductBrandSummary[];
  categories?: Category[];
  categoriesLoading?: boolean;
  brandsLoading?: boolean;
  /** A refetch is in flight — shown in the search box, not as a page-wide spinner. */
  isFetching?: boolean;
  /** Total matching the current filters, across all pages. */
  resultCount?: number;
  /** Admins only: the "Cost missing" filter. */
  showCostFilter?: boolean;
  columns?: TableToolbarProps['columns'];
  onRefresh?: () => void;
}

export const productBrandFilterPatch = (value: string): ProductFilterPatch => ({
  brand: value || undefined,
  page: 1,
});

/**
 * Everything the toolbar owns, back to defaults. `status` and `view` are
 * deliberately absent: the archived tab and the table/grid choice are how the
 * operator is looking at the catalogue, not what they filtered it down to, and
 * resetting those would feel like the page threw their place away.
 */
export const productFilterResetPatch = (): ProductFilterPatch => ({
  search: undefined,
  brand: undefined,
  categoryId: undefined,
  hasBarcode: undefined,
  trackStock: undefined,
  stockStatus: undefined,
  costMissing: undefined,
  sortBy: undefined,
  sortOrder: undefined,
  page: undefined,
});

export const hasActiveProductFilters = (filters: ProductFilterValues, search: string): boolean =>
  Boolean(search.trim())
  || Boolean(filters.brand)
  || Boolean(filters.categoryId)
  || filters.hasBarcode !== undefined
  || filters.trackStock !== undefined
  || filters.stockStatus !== undefined
  || filters.costMissing === true
  || (filters.sortBy !== undefined && filters.sortBy !== 'name')
  || (filters.sortOrder !== undefined && filters.sortOrder !== 'asc');

/**
 * Sort is one control, not two.
 *
 * A field select plus a direction select makes the operator compose "Name" and
 * "Descending" to reach "Z → A", and offers meaningless pairs like "Recently
 * added, ascending". Pairing them into named options costs one row of code and
 * removes a whole decision.
 */
export const PRODUCT_SORT_OPTIONS: Array<{
  value: string;
  label: string;
  sortBy: ProductSortBy;
  sortOrder: ProductSortOrder;
}> = [
  { value: 'name:asc', label: 'Name A → Z', sortBy: 'name', sortOrder: 'asc' },
  { value: 'name:desc', label: 'Name Z → A', sortBy: 'name', sortOrder: 'desc' },
  { value: 'brand:asc', label: 'Brand A → Z', sortBy: 'brand', sortOrder: 'asc' },
  { value: 'model:asc', label: 'Model A → Z', sortBy: 'model', sortOrder: 'asc' },
  { value: 'stock:asc', label: 'Stock: lowest first', sortBy: 'stock', sortOrder: 'asc' },
  { value: 'stock:desc', label: 'Stock: highest first', sortBy: 'stock', sortOrder: 'desc' },
  { value: 'price:desc', label: 'Manual price: high → low', sortBy: 'price', sortOrder: 'desc' },
  { value: 'price:asc', label: 'Manual price: low → high', sortBy: 'price', sortOrder: 'asc' },
  { value: 'updatedAt:desc', label: 'Recently updated', sortBy: 'updatedAt', sortOrder: 'desc' },
  { value: 'createdAt:desc', label: 'Recently added', sortBy: 'createdAt', sortOrder: 'desc' },
];

export const productSortValue = (filters: ProductFilterValues): string => {
  const candidate = `${filters.sortBy ?? 'name'}:${filters.sortOrder ?? 'asc'}`;
  return PRODUCT_SORT_OPTIONS.some((option) => option.value === candidate) ? candidate : 'name:asc';
};

export const productSortPatch = (value: string): ProductFilterPatch => {
  const option = PRODUCT_SORT_OPTIONS.find((entry) => entry.value === value) ?? PRODUCT_SORT_OPTIONS[0];
  return { sortBy: option.sortBy, sortOrder: option.sortOrder, page: 1 };
};

export const PRODUCT_STOCK_FILTER_OPTIONS: Array<{ value: ProductStockFilter; label: string }> = [
  { value: 'IN_STOCK', label: 'In stock' },
  { value: 'LOW_STOCK', label: 'Low stock' },
  { value: 'NOT_COUNTED', label: 'Not counted' },
  { value: 'OUT_OF_STOCK', label: 'Out of stock' },
  { value: 'NOT_TRACKED', label: 'Not tracked' },
  { value: 'NOT_IN_INVENTORY', label: 'Not in inventory' },
];

/** Filters chosen in the Filter panel, for the count on its button. */
export const activeFilterCount = (filters: ProductFilterValues): number =>
  [filters.categoryId, filters.brand, filters.stockStatus, filters.hasBarcode, filters.trackStock, filters.costMissing || undefined]
    .filter((value) => value !== undefined && value !== '').length;

type FilterFieldProps = Pick<ProductFiltersProps,
  'filters' | 'onChange' | 'brands' | 'brandsLoading' | 'categories' | 'categoriesLoading' | 'showCostFilter'>;

/** The contents of the Filter panel. */
export const ProductFilterFields: React.FC<FilterFieldProps> = ({
  filters, onChange, brands = [], brandsLoading = false, categories = [], categoriesLoading = false, showCostFilter = false,
}) => (
  <div className="space-y-3 p-1">
    <CategorySelect categories={categories} value={filters.categoryId ?? ''} onChange={(value) => onChange({ categoryId: value || undefined, page: 1 })} filter loading={categoriesLoading} />

    <Select
      aria-label="Filter by brand"
      value={filters.brand ?? ''}
      onChange={(event) => onChange(productBrandFilterPatch(event.target.value))}
      dir="auto"
    >
      <option value="">{brandsLoading ? 'Loading brands…' : 'All brands'}</option>
      {filters.brand && !brands.some((brand) => brand.canonical === filters.brand) && <option value={filters.brand}>{filters.brand}</option>}
      {brands.map((brand) => <option key={brand.canonical} value={brand.canonical}>{brand.canonical} ({brand.productCount})</option>)}
    </Select>

    <Select
      aria-label="Filter by stock status"
      value={filters.stockStatus ?? ''}
      onChange={(event) => onChange({ stockStatus: (event.target.value || undefined) as ProductStockFilter | undefined, page: 1 })}
    >
      <option value="">{productLabels.anyStockStatus}</option>
      {PRODUCT_STOCK_FILTER_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </Select>

    <Select
      aria-label="Filter by barcode"
      value={filters.hasBarcode === undefined ? '' : String(filters.hasBarcode)}
      onChange={(event) => onChange({ hasBarcode: event.target.value === '' ? undefined : event.target.value === 'true', page: 1 })}
    >
      <option value="">{productLabels.anyBarcode}</option>
      <option value="true">{productLabels.withBarcode}</option>
      <option value="false">{productLabels.withoutBarcode}</option>
    </Select>

    <Select
      aria-label="Filter by stock tracking"
      value={filters.trackStock === undefined ? '' : String(filters.trackStock)}
      onChange={(event) => onChange({ trackStock: event.target.value === '' ? undefined : event.target.value === 'true', page: 1 })}
    >
      <option value="">{productLabels.anyTracking}</option>
      <option value="true">{productLabels.tracked}</option>
      <option value="false">{productLabels.untracked}</option>
    </Select>

    {showCostFilter && (
      <button
        type="button"
        aria-pressed={filters.costMissing === true}
        onClick={() => onChange({ costMissing: filters.costMissing ? undefined : true, page: 1 })}
        className={filters.costMissing
          ? 'rounded-full border border-red-300 bg-red-50 px-3 py-1.5 text-sm font-semibold text-red-700'
          : 'rounded-full border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:border-red-300 hover:text-red-700'}
      >
        Cost missing
      </button>
    )}
  </div>
);

/** The list toolbar: search and scan box, Filter, Sort By, columns and refresh. */
export const ProductFilters: React.FC<ProductFiltersProps> = (props) => {
  const { filters, search, onSearchChange, onChange, onSearchSubmit, onReset, searchInputRef, isFetching = false, resultCount, columns, onRefresh } = props;
  return (
    <section aria-label="Product filters" className="space-y-2">
      <TableToolbar
        searchRef={searchInputRef}
        search={{
          value: search, onChange: onSearchChange, onSubmit: onSearchSubmit,
          busy: isFetching, label: 'Search products', placeholder: productLabels.searchPlaceholder,
        }}
        filter={{ content: <ProductFilterFields {...props} />, active: activeFilterCount(filters), className: 'w-80' }}
        sort={{ value: productSortValue(filters), options: PRODUCT_SORT_OPTIONS, onChange: (value) => onChange(productSortPatch(value)) }}
        columns={columns}
        onRefresh={onRefresh}
      />
      <div className="no-print flex flex-wrap items-center gap-3">
        <span className="text-xs text-slate-500" aria-live="polite">
          {resultCount === undefined ? '' : `${resultCount} ${resultCount === 1 ? 'product' : 'products'}`}
        </span>
        {hasActiveProductFilters(filters, search) && (
          <Button variant="link" icon={<RotateCcw />} onClick={onReset}>{productLabels.resetFilters}</Button>
        )}
      </div>
    </section>
  );
};

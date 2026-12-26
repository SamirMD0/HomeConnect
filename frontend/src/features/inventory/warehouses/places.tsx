import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, FormField, Select } from '../../../components/ui';
import { warehouseKeys, warehousesApi, type BranchPlaces } from './warehouses.api';

export const SHOP_FLOOR = 'Shop floor';
export const SHOP_FLOOR_BILINGUAL = 'Shop floor / أرض المحل';

export interface PlaceOption { id: string; name: string; quantity?: number }
export interface Places {
  /** Active warehouses of the branch; empty for a branch without one. */
  warehouses: PlaceOption[];
  has: boolean;
  /** Quantities per place, only when a product was named. */
  stock?: BranchPlaces;
  failed: boolean;
  loading: boolean;
  /** Not known yet: a form must not save, as the place it would use cannot be seen. */
  blocked: boolean;
  retry: () => void;
  /** A chosen warehouse that is no longer offered. */
  gone: (warehouseId: string | null | undefined) => boolean;
  /** Pieces the chosen place holds, when a product was named. */
  held: (warehouseId: string | null | undefined) => number | undefined;
  name: (warehouseId: string | null | undefined) => string;
}

function places(on: boolean, warehouses: PlaceOption[], query: { data?: unknown; isError: boolean; refetch: () => unknown }, stock?: BranchPlaces): Places {
  const unknown = on && query.data === undefined;
  return {
    warehouses, has: warehouses.length > 0, stock,
    failed: unknown && query.isError, loading: unknown && !query.isError, blocked: unknown,
    retry: () => { void query.refetch(); },
    gone: (id) => Boolean(id) && !unknown && !warehouses.some((row) => row.id === id),
    held: (id) => stock && (id ? warehouses.find((row) => row.id === id)?.quantity ?? 0 : stock.shopFloor),
    name: (id) => id ? warehouses.find((row) => row.id === id)?.name ?? 'Warehouse' : SHOP_FLOOR,
  };
}

/** Places already read, for a screen that fetches several products at once. */
export const knownPlaces = (stock: BranchPlaces | undefined): Places => places(false, stock?.warehouses ?? [], { isError: false, refetch: () => {} }, stock);

/** The warehouses of one branch: the branch of the record or of the change being made. */
export function usePlaces(branchId: string | null | undefined, enabled = true): Places {
  const on = enabled && Boolean(branchId);
  const query = useQuery({ queryKey: warehouseKeys.list(branchId ?? undefined), queryFn: () => warehousesApi.list(branchId!), enabled: on });
  const rows = Array.isArray(query.data) ? query.data.filter((row) => row.branchId === branchId && row.isActive).map(({ id, name }) => ({ id, name })) : [];
  return places(on, rows, query);
}

/** The same, with what each place holds of one product. */
export function useProductPlaces(productId: string | null | undefined, branchId: string | null | undefined, enabled = true): Places {
  const on = enabled && Boolean(productId && branchId);
  const query = useQuery({
    queryKey: warehouseKeys.product(productId ?? '', branchId ?? ''),
    queryFn: () => warehousesApi.productPlaces(productId!, branchId!),
    enabled: on,
  });
  const stock = query.data?.branches?.find((row) => row.branchId === branchId);
  return places(on, stock?.warehouses ?? [], query, stock);
}

/** Where one product stands in every branch the viewer may see. */
export function useProductStockByPlace(productId: string | null | undefined) {
  return useQuery({
    queryKey: warehouseKeys.product(productId ?? '', 'all'),
    queryFn: () => warehousesApi.productPlaces(productId!),
    enabled: Boolean(productId),
  });
}

/** A chosen place, forgotten when the branch changes. '' is the shop floor. */
export function usePlaceChoice(branchId: string | null | undefined) {
  const [choice, setChoice] = useState({ branchId, value: '' });
  const value = choice.branchId === branchId ? choice.value : '';
  if (choice.branchId !== branchId && choice.value) setChoice({ branchId, value: '' });
  return [value, (next: string) => setChoice({ branchId, value: next })] as const;
}

export function PlaceError({ places: state, bilingual = false }: { places: Places; bilingual?: boolean }) {
  if (state.failed) {
    return <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-800">
      <span>Could not load the places of this branch.{bilingual && ' / تعذر تحميل أماكن هذا الفرع.'}</span>
      <Button size="sm" variant="secondary" onClick={state.retry}>Retry{bilingual && ' / إعادة المحاولة'}</Button>
    </div>;
  }
  return null;
}

/** No single place holds enough: choosing another one cannot help, the pieces must be brought together first. */
export const noPlaceHolds = (places: Places, needed: number) => places.has && ![undefined, ...places.warehouses.map((row) => row.id)].some((id) => (places.held(id) ?? needed) >= needed);

interface PlaceFieldProps {
  places: Places;
  value: string;
  onChange: (warehouseId: string) => void;
  label?: string;
  floorLabel?: string;
  /** The figure beside the default choice, when it does not stand for the shop floor alone. */
  floorHeld?: number;
  /** No visible label, for a row of a table or a line. */
  compact?: boolean;
  /** Names the control when there is no visible label. */
  ariaLabel?: string;
  disabled?: boolean;
  hint?: string;
  className?: string;
}

/** The one place picker. A branch without a warehouse shows nothing at all. */
export function PlaceField({ places: state, value, onChange, label = 'Place', floorLabel = SHOP_FLOOR, floorHeld, compact, ariaLabel, disabled, hint, className }: PlaceFieldProps) {
  const bilingual = floorLabel !== SHOP_FLOOR && floorLabel.includes('/');
  if (state.failed) return <PlaceError places={state} bilingual={bilingual} />;
  if (!state.has && !state.gone(value)) return null;
  const count = (id: string) => { const held = state.held(id); return held === undefined ? '' : ` (${held})`; };
  const options = <>
    <option value="">{floorLabel}{floorHeld === undefined ? count('') : ` (${floorHeld})`}</option>
    {state.warehouses.map((row) => <option key={row.id} value={row.id}>{row.name}{count(row.id)}</option>)}
    {state.gone(value) && <option value={value}>Unavailable warehouse, choose again</option>}
  </>;
  if (compact) return <Select aria-label={ariaLabel ?? label} className={className} disabled={disabled} value={value} onChange={(event) => onChange(event.target.value)}>{options}</Select>;
  return <FormField label={label} hint={hint} className={className}>{(field) => <Select {...field} disabled={disabled} value={value} onChange={(event) => onChange(event.target.value)}>{options}</Select>}</FormField>;
}

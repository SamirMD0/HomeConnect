/** The rules of places as plain functions (no React Native). */
import type { BranchPlaces } from './warehouse-api';

export type PlaceStatus = 'loading' | 'error' | 'none' | 'ready';
export interface Places {
  /** 'none': the branch has no warehouse, so the screen looks as it always did. */
  status: PlaceStatus;
  data: BranchPlaces | null;
  retry: () => void;
}
export interface PlaceRef { productId: string; branchId: string }

export const PLACES_FAILED = 'Could not load the places of this branch.';
export const PLACE_GONE = 'Unavailable warehouse, choose again';
export const BRING_TOGETHER = 'No single place holds enough. Bring the stock together with Move stock first.';

export const NO_PLACES: Places = { status: 'none', data: null, retry: () => {} };

export function placeStatus(query: { isError: boolean; data?: BranchPlaces | null }): PlaceStatus {
  if (query.data === undefined) return query.isError ? 'error' : 'loading';
  return query.data?.warehouses.length ? 'ready' : 'none';
}
/** A chosen warehouse the branch no longer offers: never quietly replaced. */
export const placeGone = (places: Places, value: string | null | undefined) =>
  Boolean(value) && places.status !== 'loading' && places.status !== 'error' && !places.data?.warehouses.some((place) => place.id === value);
/** Nothing is saved while the places are unknown or the chosen one is gone. */
export const placeBlocked = (places: Places, value?: string | null) =>
  places.status === 'loading' || places.status === 'error' || placeGone(places, value);
/** Null or empty is the shop floor. */
export const placeHeld = (data: BranchPlaces | null, value: string | null | undefined) =>
  !data ? undefined : value ? data.warehouses.find((place) => place.id === value)?.quantity : data.shopFloor;
export const placeName = (data: BranchPlaces | null, value: string | null | undefined) =>
  value ? data?.warehouses.find((place) => place.id === value)?.name ?? 'Warehouse' : 'Shop floor';
/** The branch has the pieces, but split: a line that leaves one place cannot. */
export const needsGathering = (data: BranchPlaces | null, quantity: number) =>
  Boolean(data?.warehouses.length) && data!.total >= quantity && data!.shopFloor < quantity && data!.warehouses.every((place) => place.quantity < quantity);

/** Why a line that takes `quantity` pieces out of a place cannot go, or ''. Branches without a warehouse are left as before. */
export function takeProblem(places: Places, warehouseId: string | null | undefined, quantity: number): string {
  if (places.status === 'loading') return 'Reading the places…';
  if (places.status === 'error') return PLACES_FAILED;
  if (placeGone(places, warehouseId)) return PLACE_GONE;
  if (places.status !== 'ready') return '';
  const held = placeHeld(places.data, warehouseId) ?? 0;
  if (quantity <= held) return '';
  if (needsGathering(places.data, quantity)) return BRING_TOGETHER;
  return `${placeName(places.data, warehouseId)} holds ${held}, needed ${quantity}. Choose a place that holds enough or lower the quantity.`;
}

/** What the branch's warehouses hold of the product together. */
export const stored = (data: BranchPlaces | null) => data?.warehouses.reduce((sum, place) => sum + place.quantity, 0) ?? 0;
export const countBelowWarehouses = (data: BranchPlaces | null, counted: number) =>
  data?.warehouses.length && counted < stored(data)
    ? `The warehouses of this branch hold ${stored(data)}, so the whole branch cannot be ${counted}. Count the warehouse itself first, then the whole branch.`
    : '';

/**
 * One stock change in one place. A count with no warehouse counts the whole
 * branch; any other change with none is made on the shop floor.
 */
export function movementPlace(places: Places, warehouseId: string, type: string, total: number | undefined) {
  const counting = type === 'STOCK_COUNT';
  const now = warehouseId ? placeHeld(places.data, warehouseId) ?? 0
    : !counting && places.status === 'ready' ? places.data!.shopFloor : total;
  return {
    now,
    /**
     * What the PC compares before it saves: the warehouse when one is chosen,
     * otherwise the branch total, also for a change on the shop floor.
     */
    expectedBefore: warehouseId ? now : total,
    problem(quantity: number): string {
      if (places.status === 'loading') return 'Reading the places…';
      if (places.status === 'error') return PLACES_FAILED;
      if (placeGone(places, warehouseId)) return PLACE_GONE;
      if (places.status !== 'ready') return '';
      if (counting) return warehouseId ? '' : countBelowWarehouses(places.data, quantity);
      return (type === 'MANUAL_REMOVE' || type === 'DAMAGE_LOSS') ? takeProblem(places, warehouseId, quantity) : '';
    },
  };
}

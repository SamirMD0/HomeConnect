/**
 * Stock hub and product screens as plain data (no React Native).
 * Quantities, statuses and prices are the PC's; nothing is added up here.
 */
import { formatMoney } from '@shared/money-format';
import type { ProductRead, StockMovementRead } from '@shared/lookup-contracts';
import type { ProductStockFilter } from '../api/catalog-api';
import type { KitTone } from '../kit/tone';

export type StockChip = 'all' | ProductStockFilter;

/**
 * Status chips: the PC's list filters by stock status before paging, so each
 * chip is a server filter. The cloud copy cannot filter by status: All only.
 */
export function stockChips(cloud: boolean): { value: StockChip; label: string }[] {
  return cloud
    ? [{ value: 'all', label: 'All' }]
    : [
        { value: 'all', label: 'All' },
        { value: 'LOW_STOCK', label: 'Low' },
        { value: 'OUT_OF_STOCK', label: 'Out' },
        { value: 'NOT_TRACKED', label: 'Not tracked' },
      ];
}

/** `?stock=LOW_STOCK` (Home) opens the list on that chip, when the chip exists. */
export function chipFromParam(value: string | undefined, cloud: boolean): StockChip {
  return stockChips(cloud).some((chip) => chip.value === value) ? (value as StockChip) : 'all';
}

/** The pill next to a product: green quantity, amber "2 low", red "Out". */
export function stockPill(product: Pick<ProductRead, 'stockStatus' | 'stockQuantity' | 'trackStock'>): { label: string; tone: KitTone } {
  if (!product.trackStock || product.stockStatus === 'NOT_TRACKED') return { label: 'Not tracked', tone: 'neutral' };
  if (product.stockStatus === 'OUT_OF_STOCK') return { label: 'Out', tone: 'danger' };
  if (product.stockStatus === 'LOW_STOCK') return { label: `${product.stockQuantity} low`, tone: 'warning' };
  if (product.stockStatus === 'NOT_IN_INVENTORY' || product.stockStatus === 'NOT_COUNTED') return { label: 'Not counted', tone: 'neutral' };
  return { label: `${product.stockQuantity} in stock`, tone: 'success' };
}

/** The shelf price: cash incl. VAT when the PC prices it, else the net/list price. */
export function shelfPrice(product: Pick<ProductRead, 'pricing' | 'netPrice' | 'price' | 'priceCurrency'>) {
  const value = product.pricing?.cashPriceIncVat ?? product.pricing?.cashPrice ?? product.netPrice ?? product.price;
  return value ? formatMoney(value, product.priceCurrency ?? 'USD') : undefined;
}

export const sortOptions: { value: 'name' | 'price' | 'stock' | 'updatedAt'; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'stock', label: 'Stock (lowest)' },
  { value: 'price', label: 'Price (highest)' },
  { value: 'updatedAt', label: 'Recently changed' },
];

/** The PC's StockMovementType values (backend/prisma/schema.prisma) in words. */
const MOVEMENT_LABELS: Record<string, string> = {
  OPENING_BALANCE: 'Opening count',
  MANUAL_ADD: 'Added',
  MANUAL_REMOVE: 'Removed',
  STOCK_COUNT: 'Counted',
  DAMAGE_LOSS: 'Damaged',
  RETURN_TO_STOCK: 'Returned',
  PURCHASE_RECEIPT: 'Received',
  SALE_FULFILLMENT: 'Sold',
  SALE_CANCEL_RESTORE: 'Sale cancelled',
  SALE_RETURN_SELLABLE: 'Customer return',
  SALE_RETURN_REVERSAL: 'Customer return reversed',
  SERVICE_PART_USED: 'Used in service',
  PURCHASE_RECEIPT_REVERSAL: 'Receiving voided',
};
export function movementLabel(type: string) {
  if (MOVEMENT_LABELS[type]) return MOVEMENT_LABELS[type];
  const text = type.replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export type MovementLine = {
  id: string;
  /** "+5", "-2", "0". */
  change: string;
  label: string;
  date: string;
  /** "18 → 23" */
  fromTo: string;
  tone: KitTone;
  reason: string;
};

/**
 * One movement as one line: "+5 Received · 12 Nov · 18 → 23", all the PC's
 * numbers. The reason is shown on tap.
 */
export function movementLine(movement: StockMovementRead): MovementLine {
  const change = movement.quantityChange;
  return {
    id: movement.id,
    change: `${change > 0 ? '+' : ''}${change}`,
    label: movementLabel(movement.movementType),
    date: movement.createdAt,
    fromTo: `${movement.quantityBefore} → ${movement.quantityAfter}`,
    tone: change > 0 ? 'success' : change < 0 ? 'danger' : 'neutral',
    reason: [movement.reason, movement.note].filter(Boolean).join(' · '),
  };
}

/**
 * Gauge fill for the stock block, display only: the reorder level sits at
 * the middle of the bar, so twice the reorder level fills it. Without a
 * reorder level the bar is full when there is any stock.
 */
export function stockGauge(quantity: number, reorderLevel: number | null) {
  if (quantity <= 0) return { fill: 0, marker: reorderLevel ? 0.5 : undefined };
  if (!reorderLevel || reorderLevel <= 0) return { fill: 1, marker: undefined };
  return { fill: Math.min(1, quantity / (reorderLevel * 2)), marker: 0.5 };
}

/** The PC's PricingUnavailableReason codes (pricing-resolution.ts) in words. */
const PRICING_REASONS: Record<string, string> = {
  MANUAL_PRICE_CONFIGURED: 'Manual price',
  MISSING_COST_PRICE: 'No cost price yet',
  MISSING_PRESET: 'No pricing preset',
  NO_DEFAULT_PRESET: 'No default preset',
  INCOMPLETE_CUSTOM_PRICING: 'Custom pricing incomplete',
};
export function pricingReason(code: string | undefined) {
  if (!code) return undefined;
  if (PRICING_REASONS[code]) return PRICING_REASONS[code];
  const text = code.replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}


/**
 * Session bar figures: how many products and how many units the user has
 * scanned or typed in this count / receiving. These are the phone's own
 * session quantities, not PC stock.
 */
export function sessionSummary<T>(lines: T[], quantity: (line: T) => number) {
  return { items: lines.length, units: lines.reduce((sum, line) => sum + quantity(line), 0) };
}

/** "+3" / "-2" / "0" for a count difference already worked out by stock-logic. */
export const signed = (value: number) => (value > 0 ? `+${value}` : String(value));

// ------------------------------------------------------- quantity per branch

export type BranchQuantityInput = { branchId: string; name?: string; quantity: number; openedAt?: string | null; /** Only the PC on shop Wi-Fi says so. */ isActive?: boolean };

/** Per-branch rows: the cloud copy sends `branchQuantities`, the PC on shop Wi-Fi sends `stock.branches`. */
/** Unassigned and in-transit units, for administrators only: staff never get these lines. */
export function productExtraStock(
  product: { unassignedQuantity?: number; inTransitQuantity?: number; stock?: { unassigned?: number; inTransit?: number } | null },
  admin: boolean
) {
  if (!admin) return {};
  return { unassigned: product.stock?.unassigned ?? product.unassignedQuantity, inTransit: product.stock?.inTransit ?? product.inTransitQuantity };
}

export function productBranchQuantities(product: { branchQuantities?: BranchQuantityInput[]; stock?: { branches?: BranchQuantityInput[] } | null }) {
  return product.branchQuantities ?? product.stock?.branches;
}

export interface BranchStockSummary {
  /** `1B 2J 3W`: branches with stock only, the selected branch first. */
  chips: { branchId: string; text: string; letters: string; quantity: number; selected: boolean }[];
  /** Every visible branch with its full name, zeros included, selected first. */
  rows: { branchId: string; name: string; quantity: number; selected: boolean; /** False only when the branch was never counted (openedAt is null); copies without openedAt count as counted. */ counted: boolean; /** A closed branch: its places cannot be read, only its total. */ closed: boolean }[];
  /** Admin only: stock held outside any branch, and units on their way between branches. */
  unassigned: number;
  inTransit: number;
  /** Branches plus unassigned: the product's real total (in-transit units are on the way, not on a shelf). */
  total: number;
  /** "2 in Barja, 1 in Jadra": full names, for screen readers. */
  spoken: string;
}

/** First letter of each branch name; names sharing a first letter get the shortest prefixes that tell them apart. */
export function branchLetters(names: string[]): string[] {
  const clean = names.map((name) => name.trim());
  return clean.map((name, index) => {
    if (!name) return '•';
    const chars = Array.from(name);
    const same = clean.map((other, at) => ({ other, at })).filter(({ other, at }) => at !== index && Array.from(other)[0]?.toLowerCase() === chars[0]!.toLowerCase());
    if (!same.length) return chars[0]!.toUpperCase();
    for (let length = 2; length <= chars.length; length += 1) {
      const prefix = chars.slice(0, length).join('').toLowerCase();
      if (same.every(({ other }) => !Array.from(other).slice(0, length).join('').toLowerCase().startsWith(prefix) || Array.from(other).length < length)) {
        return chars[0]!.toUpperCase() + chars.slice(1, length).join('').toLowerCase();
      }
    }
    return name;
  });
}

/**
 * Per-branch quantities for the stock list. `rows` is what the phone already
 * projected to the branches this user may see: nothing is added here, so staff
 * never get a branch they cannot access. `names` fills in a missing branch name.
 */
export function branchStockSummary(
  rows: readonly BranchQuantityInput[] | undefined,
  selectedBranchId?: string | null,
  names: Readonly<Record<string, string>> = {},
  extras: { unassigned?: number; inTransit?: number } = {}
): BranchStockSummary | null {
  if (!rows?.length) return null;
  const all = rows.map((row) => ({ branchId: row.branchId, name: row.name?.trim() || names[row.branchId] || 'Branch', quantity: row.quantity, counted: row.openedAt !== null, closed: row.isActive === false }));
  const letters = branchLetters(all.map((row) => row.name));
  const ordered = all
    .map((row, index) => ({ ...row, letters: letters[index]!, selected: row.branchId === selectedBranchId }))
    .sort((a, b) => Number(b.selected) - Number(a.selected));
  const withStock = ordered.filter((row) => row.quantity > 0);
  return {
    chips: withStock.map((row) => ({ branchId: row.branchId, text: `${row.quantity}${row.letters}`, letters: row.letters, quantity: row.quantity, selected: row.selected })),
    rows: ordered.map(({ branchId, name, quantity, selected, counted, closed }) => ({ branchId, name, quantity, selected, counted, closed })),
    unassigned: Math.max(0, extras.unassigned ?? 0),
    inTransit: Math.max(0, extras.inTransit ?? 0),
    total: all.reduce((sum, row) => sum + row.quantity, 0) + Math.max(0, extras.unassigned ?? 0),
    spoken: withStock.map((row) => `${row.quantity} in ${row.name}`).join(', '),
  };
}

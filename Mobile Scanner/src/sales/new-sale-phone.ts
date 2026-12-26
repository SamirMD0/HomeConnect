/**
 * M10 New sale on the phone: the pieces the screen needs, as plain data.
 * The sale model itself (totals, problems, payload) is shared with the PC
 * page (shared/new-sale-model). The PC checks everything again when the
 * outbox delivers the sale, with the user's real role.
 */
import type { DepositRow } from '@shared/deposits';
import type { ProductRead } from '@shared/lookup-contracts';
import {
  buildNewSalePayload,
  lineStockBranch,
  placeProblems,
  saleProblems,
  startCash,
  type BranchStock,
  type PaymentMethod,
  type SaleCurrency,
  type SaleDeposit,
  type SaleDraft,
  type SaleLine,
} from '@shared/new-sale-model';
import type { TreasuryBox } from '../funds/funds-model';
import type { Places } from '../stock/places-model';

export interface BoxChoice { id: string; name: string; isDefault: boolean }
export interface BoxContext { userId: string; userName: string; role: string; branchId: string }

/**
 * The boxes a payment may go into, default first, mirroring the PC's
 * saleBoxOptions: cash goes to your own custody box (made on first use) or a
 * branch cash box you keep (an admin: any); card and transfer to the bank box
 * (only an admin picks one); a cheque to the cheque wallet. Never empty:
 * a message explains instead.
 */
export function saleBoxChoices(boxes: TreasuryBox[], context: BoxContext, currency: SaleCurrency, method: PaymentMethod): BoxChoice[] | { problem: string } {
  const here = boxes.filter((box) => box.branchId === context.branchId && box.currency === currency);
  const byName = (a: TreasuryBox, b: TreasuryBox) => a.name.localeCompare(b.name);
  if (method === 'CHECK') {
    const wallet = here.find((box) => box.kind === 'CHEQUE_WALLET');
    if (wallet && !wallet.isActive) return { problem: 'The cheque wallet is inactive. Ask an admin.' };
    return [{ id: wallet?.id ?? `cheque-wallet:${context.branchId}:${currency}`, name: wallet?.name ?? `Cheque wallet ${currency}`, isDefault: true }];
  }
  if (method === 'CARD' || method === 'BANK_TRANSFER') {
    const banks = here.filter((box) => box.kind === 'BANK' && box.isActive).sort(byName);
    if (!banks.length) return { problem: `No active ${currency} bank box in this branch. Ask an admin.` };
    const fallback = { id: `bank-default:${context.branchId}:${currency}`, name: banks.length === 1 ? banks[0]!.name : 'Shop bank box', isDefault: true };
    if (context.role !== 'ADMIN' || banks.length === 1) return [fallback];
    return [fallback, ...banks.map((box) => ({ id: box.id, name: box.name, isDefault: false }))];
  }
  const own = here.find((box) => box.kind === 'CUSTODY' && box.ownerUserId === context.userId);
  const choices: BoxChoice[] = [];
  if (!own || own.isActive)
    choices.push({ id: own?.id ?? `custody:${context.userId}:${context.branchId}:${currency}`, name: own?.name ?? `My cash · ${currency}`, isDefault: true });
  const kept = here
    .filter((box) => box.kind === 'BRANCH_CASH' && box.isActive && (context.role === 'ADMIN' || box.keepers.some((keeper) => keeper.userId === context.userId)))
    .sort(byName);
  for (const box of kept) choices.push({ id: box.id, name: box.name, isDefault: !choices.length });
  return choices.length ? choices : { problem: 'No cash box is open for you in this branch and currency. Ask an admin.' };
}

/** The default box for a payment, or '' when there is none (the problem is shown instead). */
export function defaultBox(choices: ReturnType<typeof saleBoxChoices>): string {
  return Array.isArray(choices) ? (choices.find((choice) => choice.isDefault) ?? choices[0])?.id ?? '' : '';
}

/** Stock per place for a product, from what the phone holds (this phone's branches). */
export function productStock(product: Pick<ProductRead, 'stock' | 'branchQuantities'>, names: Record<string, string>): BranchStock[] {
  const rows = product.stock?.branches ?? product.branchQuantities ?? [];
  return rows.map((row) => ({ id: row.branchId, name: names[row.branchId] ?? row.name ?? 'Branch', quantity: Math.max(0, row.quantity) }));
}

/** The branches whose places the sale needs: where each line's goods leave from now. */
export const salePlaceRefs = (lines: SaleLine[], sellingBranchId: string) =>
  lines.flatMap((line) => {
    const branchId = lineStockBranch(line, sellingBranchId);
    return line.productId && line.trackStock && branchId ? [{ productId: line.productId, branchId }] : [];
  });

/**
 * The stock the draft was built with, plus where it stands now. A branch without
 * a warehouse keeps its figures exactly; one with warehouses takes the current total.
 */
export function withPlaces(
  stock: Record<string, BranchStock[]>,
  lines: SaleLine[],
  sellingBranchId: string,
  placesOf: (productId: string, branchId: string) => Places
): Record<string, BranchStock[]> {
  const merged = { ...stock };
  for (const { productId, branchId } of salePlaceRefs(lines, sellingBranchId)) {
    const data = placesOf(productId, branchId).data;
    if (!data) continue;
    const rows = merged[productId] ?? [];
    const row = rows.find((item) => item.id === branchId) ?? { id: branchId, name: data.branchName, quantity: data.total };
    const next: BranchStock = data.warehouses.length
      ? { ...row, quantity: data.total, shopFloor: data.shopFloor, warehouses: data.warehouses }
      : { ...row, warehouses: [] };
    merged[productId] = rows.some((item) => item.id === branchId) ? rows.map((item) => (item.id === branchId ? next : item)) : [...rows, next];
  }
  return merged;
}

/** Nothing is saved while a line's places are unknown: the wrong place could be chosen unseen. */
export function placeReadProblems(lines: SaleLine[], sellingBranchId: string, placesOf: (productId: string, branchId: string) => Places): string[] {
  const states = salePlaceRefs(lines, sellingBranchId).map((ref) => placesOf(ref.productId, ref.branchId).status);
  if (states.includes('error')) return ['Could not load the places of this branch. Press Retry on the line.'];
  return states.includes('loading') ? ['Reading the places…'] : [];
}

/** A warehouse belongs to one branch: another stock source starts on the shop floor. */
export const withSource = (line: SaleLine, source: Pick<SaleLine, 'stockSource' | 'stockBranchId'>): SaleLine =>
  line.stockSource === source.stockSource && (line.stockBranchId ?? null) === source.stockBranchId ? line : { ...line, ...source, warehouseId: null };

/** The line keeps what its place holds; the rest becomes a second line for the seller to place. */
export const splitLine = (lines: SaleLine[], key: string, held: number, newKey: string): SaleLine[] =>
  lines.flatMap((line) => (line.key === key
    ? [{ ...line, quantity: held }, { ...line, key: newKey, quantity: line.quantity - held, warehouseId: null }]
    : [line]));

/** Labels for a line's stock source, as the PC page shows them. */
export function sourceLabel(line: Pick<SaleLine, 'stockSource' | 'stockBranchId'>, names: Record<string, string>): string {
  const place = (line.stockBranchId && names[line.stockBranchId]) || 'another branch';
  switch (line.stockSource) {
    case 'FROM_BRANCH': return `Sell from ${place}`;
    case 'TRANSFER': return `Transfer here from ${place} first`;
    case 'WAITING': return 'Waiting for stock';
    default: return 'From this branch';
  }
}

/** The sources a line may use: invoices may also transfer first or wait. */
export function sourceOptions(mode: SaleDraft['mode'], sellingBranchId: string, stock: BranchStock[], quantity: number) {
  const options: Pick<SaleLine, 'stockSource' | 'stockBranchId'>[] = [{ stockSource: 'HERE', stockBranchId: null }];
  for (const place of stock.filter((row) => row.id !== sellingBranchId && row.quantity >= quantity)) {
    options.push({ stockSource: 'FROM_BRANCH', stockBranchId: place.id });
    if (mode === 'INVOICE') options.push({ stockSource: 'TRANSFER', stockBranchId: place.id });
  }
  if (mode === 'INVOICE') options.push({ stockSource: 'WAITING', stockBranchId: null });
  return options;
}

/** Problems the phone can see, plus the ones only the phone has (no rate, a box problem). */
export function phoneSaleProblems(draft: SaleDraft & { customerActionId?: string | null }, lbpRate: number, canInvoice: boolean, stock: Record<string, BranchStock[]>, sellingBranchId: string): string[] {
  const problems = saleProblems(withQueuedCustomer(draft), lbpRate, canInvoice);
  // A branch with warehouses is checked place by place, all lines of one product and place together.
  const short = placeProblems(draft.lines, sellingBranchId, (productId) => stock[productId]);
  const said = new Set<object>();
  for (const line of draft.lines) {
    const place = short[line.key];
    if (place) {
      if (!said.has(place))
        problems.push(place.gone ? `${line.name}: that warehouse is no longer available. Choose the place again.`
          : `${line.name}: ${place.name ?? 'Shop floor'} holds ${place.held}, needed ${place.needed}. Choose a place that holds enough, split the line or lower the quantity.`);
      said.add(place);
      continue;
    }
    if (!line.productId || !line.trackStock || line.stockSource === 'WAITING' || line.stockSource === 'TRANSFER') continue;
    const from = line.stockSource === 'FROM_BRANCH' ? line.stockBranchId : sellingBranchId;
    const held = stock[line.productId]?.find((row) => row.id === from)?.quantity;
    if (held !== undefined && held < line.quantity)
      problems.push(`Only ${held} of ${line.name} ${line.stockSource === 'HERE' ? 'here' : 'there'}.${draft.mode === 'INVOICE' ? ' Choose Waiting for stock or another place.' : ' Make an invoice to wait for stock.'}`);
  }
  return problems;
}

/** A new sale is a Quick sale with an automatic full cash payment: add products and confirm. */
export function emptySale(orderDate: string): SaleDraft {
  return startCash({ mode: 'QUICK', currency: 'USD', orderDate, customerId: null, salesChannel: 'SHOP_DIRECT', deliveryDate: '', deliveryFee: '0', deliveryAddress: '', debtDueDate: '', notes: '', lines: [], payments: [] }, 'auto-cash');
}

/** The phone's draft: the shared sale plus the customer's name for the screen. */
export interface PhoneSale extends SaleDraft {
  customerName: string;
  /** A customer quick-added on this phone and still queued (away from the shop): the sale names that action. */
  customerActionId?: string | null;
  lastScanKey?: string;
  /** Stock per place for each product, as the phone held it when the line was added. */
  stock?: Record<string, BranchStock[]>;
}
export type SaleCustomer = Pick<PhoneSale, 'customerId' | 'customerName'> & { customerActionId?: string | null };

/** The sale with another customer, or none. A deposit belongs to its customer, so it goes when they change. */
export function withCustomer(sale: PhoneSale, customer: SaleCustomer | null): PhoneSale {
  const next = { customerId: customer?.customerId ?? null, customerActionId: customer?.customerActionId ?? null, customerName: customer?.customerName ?? '' };
  const same = Boolean(next.customerId) && next.customerId === sale.customerId;
  return { ...sale, ...next, ...(sale.deposits && !same ? { deposits: [] } : {}) };
}
type UsableDeposit = Pick<DepositRow, 'id' | 'free'>;

/** Chosen deposits that can no longer be used. None are known to be lost while deposits are not loaded. */
export const lostDeposits = (sale: Pick<PhoneSale, 'deposits'>, usable: UsableDeposit[] | undefined): SaleDeposit[] =>
  usable ? (sale.deposits ?? []).filter((deposit) => !usable.some((row) => row.id === deposit.advanceId)) : [];
export type PhoneSalePayload = ReturnType<typeof buildNewSalePayload> & { customerActionId?: string };

/** A queued quick-added customer counts as chosen (the PC applies it before the sale). */
const withQueuedCustomer = (draft: SaleDraft & { customerActionId?: string | null }): SaleDraft =>
  !draft.customerId && draft.customerActionId ? { ...draft, customerId: draft.customerActionId } : draft;

/**
 * The sale as the PC takes it, with the rate this phone converted split payments at.
 * For a queued quick-added customer it names that action instead (customerActionId):
 * the worker gives the sale the customer the PC created or matched.
 */
export function buildPhoneSalePayload(sale: PhoneSale, idempotencyKey: string, lbpRate = 0): PhoneSalePayload {
  const payload = buildNewSalePayload(sale, idempotencyKey, lbpRate);
  return !sale.customerId && sale.customerActionId ? { ...payload, customerId: null, customerActionId: sale.customerActionId } : payload;
}

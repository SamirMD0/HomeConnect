import { Decimal } from '@prisma/client/runtime/library';
import { AppError } from '../../lib/errors';

// Do not change Decimal's global settings: price/VAT/money rules keep theirs.
const D = Decimal.clone({ precision: 50, rounding: Decimal.ROUND_HALF_UP });
const maximum = new D('999999999999.999999');
const invalid = () => new AppError('Inventory value needs review. Ask an admin to check the stock records. / تحتاج قيمة المخزون إلى مراجعة. اطلب من المسؤول مراجعة سجلات المخزون.',409,'INVENTORY_COST_INVALID');
const whole = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= 2147483647;
const six = (value: Decimal) => value.toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
function amount(value: Decimal | string): Decimal {
  try {
    const parsed = new D(value.toString());
    if (!parsed.isFinite() || parsed.isNegative() || parsed.greaterThan(maximum) || parsed.decimalPlaces() > 6) throw invalid();
    return parsed;
  } catch { throw invalid(); }
}

export type CostBasis = 'ACTUAL' | 'ESTIMATED' | 'MISSING';
export interface CostState { valuedQuantity: number; inventoryValueUsd: Decimal | string; costBasis: CostBasis }
export type CostValuation =
  | {kind:'AVERAGE'}
  | {kind:'PURCHASE'; costUsd: Decimal | string}
  | {kind:'SAVED'; costUsd: Decimal | string | null | undefined; costBasis?: CostBasis | null}
  | {kind:'LOCATION'}
  | {kind:'TRANSFER_LOSS'; quantity:number};
export interface CostResult extends CostState {
  inventoryValueUsd: Decimal;
  averageCostUsd: Decimal | null;
  costUsd: Decimal;
  unitCostUsd: Decimal;
  movementCostBasis: CostBasis;
}
export function unitCostForDisplay(costUsd: Decimal | string, quantity: number): Decimal {
  if (!whole(quantity) || !quantity) throw invalid();
  return six(amount(costUsd).div(quantity));
}
/** Prices a provisional share without pretending those units enter stock. */
export function currentCostShare(state: CostState, quantity: number): Decimal {
  const value = amount(state.inventoryValueUsd);
  if (!whole(state.valuedQuantity) || !whole(quantity) || (!state.valuedQuantity && !value.isZero())) throw invalid();
  return state.valuedQuantity ? six(value.mul(quantity).div(state.valuedQuantity)) : new D(0);
}
export function purchaseCostUsd(unitPriceExVat: Decimal | string, quantity: number, currency: 'USD'|'LBP', exchangeRate: Decimal | string): Decimal {
  const price=amount(unitPriceExVat),rate=amount(exchangeRate);
  if (!whole(quantity) || !quantity || rate.isZero() || !['USD','LBP'].includes(currency) || (currency==='USD' && !rate.equals(1))) throw invalid();
  return amount(six(price.mul(quantity).div(rate)));
}
export function applyInventoryCost(state: CostState, change: number, valuation: CostValuation): CostResult {
  const value = amount(state.inventoryValueUsd);
  if (!whole(state.valuedQuantity) || (!state.valuedQuantity && !value.isZero()) || !Number.isSafeInteger(change)) throw invalid();
  if (!['ACTUAL','ESTIMATED','MISSING'].includes(state.costBasis)) throw invalid();
  const location = valuation.kind === 'LOCATION';
  const delta = valuation.kind === 'TRANSFER_LOSS' ? -valuation.quantity : location ? 0 : change;
  if (valuation.kind === 'TRANSFER_LOSS' && (change !== 0 || !whole(valuation.quantity) || !valuation.quantity)) throw invalid();
  const quantity = state.valuedQuantity + delta;
  if (!whole(quantity)) throw invalid();
  const units = Math.abs(delta);
  if (!units && ((valuation.kind==='SAVED' && valuation.costUsd!=null && !amount(valuation.costUsd).isZero()) || valuation.kind==='PURCHASE')) throw invalid();
  let cost = new D(0), sourceBasis = state.costBasis, movementBasis = state.costBasis;
  if (!location && units) {
    if (valuation.kind === 'PURCHASE') {
      if (delta <= 0) throw invalid();
      cost = amount(valuation.costUsd);
      sourceBasis = movementBasis = 'ACTUAL';
    } else if (valuation.kind === 'SAVED' && valuation.costUsd != null) {
      cost = amount(valuation.costUsd);
      sourceBasis = movementBasis = valuation.costBasis ?? 'ESTIMATED';
      if (delta < 0) cost = cost.negated();
    } else {
      // Work from the value share, never the rounded average. Gains may exceed
      // the current quantity; they enter at the same exact value ratio.
      cost = state.valuedQuantity ? (delta < 0 && units === state.valuedQuantity ? value : six(value.mul(units).div(state.valuedQuantity))) : new D(0);
      sourceBasis = state.valuedQuantity ? state.costBasis : 'MISSING';
      movementBasis = valuation.kind === 'SAVED' ? 'ESTIMATED' : sourceBasis;
      if (delta < 0) cost = cost.negated();
    }
  }
  const nextValue = value.plus(cost);
  if (nextValue.isNegative() || nextValue.greaterThan(maximum) || (!quantity && !nextValue.isZero())) throw invalid();
  const average = quantity ? six(nextValue.div(quantity)) : null;
  const basis = delta > 0
    ? (sourceBasis === 'ACTUAL' || (state.valuedQuantity > 0 && state.costBasis === 'ACTUAL') ? 'ACTUAL'
      : sourceBasis === 'ESTIMATED' || (state.valuedQuantity > 0 && state.costBasis === 'ESTIMATED') ? 'ESTIMATED' : 'MISSING')
    : state.costBasis;
  return {
    valuedQuantity: quantity, inventoryValueUsd: nextValue, averageCostUsd: average,
    costUsd: cost, unitCostUsd: units ? six(cost.abs().div(units)) : location && state.valuedQuantity ? six(value.div(state.valuedQuantity)) : new D(0),
    costBasis: basis, movementCostBasis: movementBasis,
  };
}
export function allocateSavedCost(total: Decimal | string, sold: number, returned: number, previousQuantity: number, previousCost: Decimal | string): Decimal {
  const value = amount(total), used = amount(previousCost);
  if (!whole(sold) || !sold || !whole(returned) || !returned || !whole(previousQuantity) || previousQuantity + returned > sold || used.greaterThan(value)) throw invalid();
  const result = previousQuantity + returned === sold ? value.minus(used) : six(value.mul(returned).div(sold));
  if (used.plus(result).greaterThan(value)) throw invalid();
  return result;
}

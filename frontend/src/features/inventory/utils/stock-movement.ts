import type { WiredStockMovementType } from '../types/inventory.types';

export const movementLabels: Record<WiredStockMovementType, string> = {
  MANUAL_ADD: 'Add stock',
  MANUAL_REMOVE: 'Remove stock',
  STOCK_COUNT: 'Correct stock count',
  DAMAGE_LOSS: 'Damage or loss',
  RETURN_TO_STOCK: 'Return to stock',
};

export function movementAfter(type: WiredStockMovementType, before: number, quantity: number): number {
  if (type === 'STOCK_COUNT') return quantity;
  if (type === 'MANUAL_REMOVE' || type === 'DAMAGE_LOSS') return before - quantity;
  return before + quantity;
}

export function validateMovementForm(type: WiredStockMovementType, quantity: number, reason: string): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!Number.isInteger(quantity) || quantity < 0 || (type !== 'STOCK_COUNT' && quantity === 0)) errors.quantity = 'Enter a valid whole quantity';
  if (!reason.trim()) errors.reason = 'Reason is required';
  return errors;
}

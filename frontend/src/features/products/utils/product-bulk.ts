import type { ProductBulkAction, ProductBulkKeepReason, ProductBulkResult } from '../types/product.types';

/** Each reason as a verb phrase, so "1 has" and "3 have" both read naturally. */
const KEEP_REASONS: Record<ProductBulkKeepReason, { one: string; many: string }> = {
  SALES_HISTORY: { one: 'has sales history', many: 'have sales history' },
  STOCK_HISTORY: { one: 'has stock or stock history', many: 'have stock or stock history' },
  PURCHASE_HISTORY: { one: 'has purchase history', many: 'have purchase history' },
  REPAIR_HISTORY: { one: 'has repair jobs', many: 'have repair jobs' },
  PRINT_HISTORY: { one: 'has printed price cards', many: 'have printed price cards' },
  OTHER_HISTORY: { one: 'is used in other records', many: 'are used in other records' },
  NOT_ARCHIVED: { one: 'is not archived', many: 'are not archived' },
  ALREADY_ARCHIVED: { one: 'was already archived', many: 'were already archived' },
  NOT_FOUND: { one: 'no longer exists', many: 'no longer exist' },
};

const REASON_ORDER = Object.keys(KEEP_REASONS) as ProductBulkKeepReason[];

export const keepReasonText = (reason: ProductBulkKeepReason, count = 1) =>
  count === 1 ? KEEP_REASONS[reason].one : KEEP_REASONS[reason].many;

/** "12 deleted, 3 kept: 2 have sales history, 1 has stock or stock history". */
export function bulkResultSummary(result: ProductBulkResult): string {
  const verb = result.action === 'ARCHIVE' ? 'archived' : 'deleted';
  const kept = result.kept.length;
  if (!kept) return `${result.done} ${verb}`;
  const reasons = REASON_ORDER
    .filter((reason) => result.keptByReason[reason])
    .map((reason) => `${result.keptByReason[reason]} ${keepReasonText(reason, result.keptByReason[reason])}`);
  return `${result.done} ${verb}, ${kept} kept: ${reasons.join(', ')}`;
}

export const bulkActionCopy = (action: ProductBulkAction, count: number) => {
  const products = `${count} product${count === 1 ? '' : 's'}`;
  return action === 'ARCHIVE'
    ? {
      title: 'Archive selected products / أرشفة المنتجات المحددة',
      question: `Archive ${products}?`,
      detail: 'Archived products stay in history and can be restored. They no longer appear for new sales or repairs.',
      confirm: `Archive ${products}`,
    }
    : {
      title: 'Delete selected products / حذف المنتجات المحددة',
      question: `Delete ${products}?`,
      detail: 'This can’t be undone. Products with sales, stock, purchase, repair or price card history are kept, and you will see which.',
      confirm: `Delete ${products}`,
    };
};

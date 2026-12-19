import { displayModel } from '../../../../../shared/product-model';
import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { Modal } from '../../../components/ui/Modal';
import { businessLabels } from '../../../shared/labels/business-labels';
import { useBulkProductAction } from '../hooks/useProducts';
import type { ProductBulkAction, ProductBulkResult, ProductBulkTarget } from '../types/product.types';
import { normalizeProductError } from '../utils/product-form-errors';
import { bulkActionCopy, bulkResultSummary, keepReasonText } from '../utils/product-bulk';

/** How many kept products are named one by one; the rest are only counted. */
const KEPT_LIST_LIMIT = 20;

export interface ProductBulkActionRequest {
  action: ProductBulkAction;
  target: ProductBulkTarget;
  /** What the admin is told they are acting on: the selection size, or the matching total. */
  count: number;
}

/**
 * A plain confirm: how many products, and for delete that it can't be undone.
 * No reason and no password. After the action it stays open to show what was
 * done and which products were kept, and why.
 */
export const ProductBulkActionDialog: React.FC<{
  request: ProductBulkActionRequest | null;
  onClose: () => void;
  onDone: (result: ProductBulkResult) => void;
}> = ({ request, onClose, onDone }) => {
  const mutation = useBulkProductAction();
  const [result, setResult] = useState<ProductBulkResult | null>(null);
  const [error, setError] = useState('');
  if (!request) return null;
  const copy = bulkActionCopy(request.action, request.count);
  const destructive = request.action === 'DELETE';

  const confirm = () => {
    setError('');
    mutation.mutate({ action: request.action, target: request.target }, {
      onSuccess: (outcome) => {
        setResult(outcome);
        onDone(outcome);
        (outcome.kept.length ? toast : toast.success)(bulkResultSummary(outcome));
      },
      onError: (failure) => setError(normalizeProductError(failure).message),
    });
  };

  return <Modal isOpen onClose={onClose} title={copy.title}>
    {result
      ? <div className="space-y-4">
          <p role="status" className="text-sm font-semibold text-slate-900">{bulkResultSummary(result)}</p>
          {result.kept.length > 0 && <div>
            <p className="text-sm text-slate-600">Kept / لم يتم تغييرها:</p>
            <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2 text-sm">
              {result.kept.slice(0, KEPT_LIST_LIMIT).map((item) => <li key={item.id} className="flex justify-between gap-3">
                <span className="min-w-0 truncate" dir="auto">{item.name ?? 'Unavailable product'}{item.model || item.sku ? <span className="ml-2 text-slate-500">{displayModel(item)}</span> : null}</span>
                <span className="shrink-0 text-slate-500">{keepReasonText(item.reason)}</span>
              </li>)}
              {result.kept.length > KEPT_LIST_LIMIT && <li className="text-slate-500">and {result.kept.length - KEPT_LIST_LIMIT} more</li>}
            </ul>
          </div>}
          <div className="flex justify-end"><button type="button" onClick={onClose} className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white">Done / تم</button></div>
        </div>
      : <div className="space-y-4">
          <p className="text-base font-semibold text-slate-900">{copy.question}</p>
          <p className="text-sm text-slate-600">{copy.detail}</p>
          {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="rounded-lg border px-4 py-2">{businessLabels.common.cancel}</button>
            <button
              type="button"
              onClick={confirm}
              disabled={mutation.isPending}
              className={`rounded-lg px-4 py-2 font-semibold text-white disabled:opacity-50 ${destructive ? 'bg-red-600 hover:bg-red-700' : 'bg-brand-600 hover:bg-brand-700'}`}
            >
              {mutation.isPending ? 'Working… / جارٍ التنفيذ' : copy.confirm}
            </button>
          </div>
        </div>}
  </Modal>;
};

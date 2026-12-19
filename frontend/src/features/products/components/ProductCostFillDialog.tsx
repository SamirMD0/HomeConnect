import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import toast from 'react-hot-toast';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { useApplyCostFill, usePreviewCostFill } from '../hooks/useProducts';
import type { ProductCostFillPreview, ProductCostFillRow } from '../types/product.types';
import { normalizeProductError } from '../utils/product-form-errors';

/** Only rows where code and name agree on one cost start ticked. */
export function initialCostChoices(preview: ProductCostFillPreview): Record<string, string> {
  return Object.fromEntries(preview.rows.filter((row) => row.status === 'MATCH').map((row) => [row.productId, row.options[0].costUsd]));
}

const REASONS: Record<NonNullable<ProductCostFillRow['reason']>, string> = {
  NAME_DIFFERS: 'Same code, different name',
  DIFFERENT_COSTS: 'More than one cost found',
};

/**
 * Fills the cost of products that have none from the same product, matched by
 * code and name, in an uploaded file or already in the app. Nothing is saved
 * until the admin confirms, and an existing cost is never changed.
 */
export const ProductCostFillDialog: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { mutateAsync: loadPreview, isPending: loading } = usePreviewCostFill();
  const apply = useApplyCostFill();
  const [preview, setPreview] = useState<ProductCostFillPreview | null>(null);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const requestId = useRef(0);

  const load = React.useCallback(async (csvText?: string) => {
    const id = ++requestId.current;
    setError('');
    try {
      const data = await loadPreview({ csvText });
      if (id !== requestId.current) return false;
      setPreview(data);
      setChoices(initialCostChoices(data));
      return true;
    } catch (cause) {
      if (id === requestId.current) setError(normalizeProductError(cause).message);
      return false;
    }
  }, [loadPreview]);

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    setChoices({});
    setFileName('');
    void load();
  }, [open, load]);

  const matchedIds = useMemo(() => (preview?.rows ?? []).filter((row) => row.status === 'MATCH').map((row) => row.productId), [preview]);
  const items = Object.entries(choices).map(([productId, costUsd]) => ({ productId, costUsd }));
  const choose = (row: ProductCostFillRow, costUsd: string | null) => setChoices((current) => {
    const next = { ...current };
    if (costUsd) next[row.productId] = costUsd; else delete next[row.productId];
    return next;
  });
  const onFile = async (file: File | undefined) => {
    if (file && await load(await file.text())) setFileName(file.name);
  };
  const close = () => { if (!apply.isPending) { requestId.current += 1; onClose(); } };
  const save = async () => {
    setError('');
    try {
      const result = await apply.mutateAsync(items);
      toast.success(`Cost filled for ${result.filled} products${result.skipped ? `; ${result.skipped} already had a cost` : ''}`);
      onClose();
    } catch (cause) {
      setError(normalizeProductError(cause).message);
    }
  };

  return <Modal
    isOpen={open}
    onClose={close}
    title="Fill missing costs / تعبئة التكلفة الناقصة"
    description="Copies the cost from the same product, matched by code and name. Products that already have a cost are never changed."
    maxWidth="max-w-5xl"
    footer={<>
      <Button variant="secondary" onClick={close}>Cancel</Button>
      <Button onClick={save} isLoading={apply.isPending} disabled={!items.length || loading}>Fill {items.length} costs</Button>
    </>}
  >
    <div className="space-y-4">
      <label className="block text-sm font-medium text-slate-700">
        <span className="inline-flex items-center gap-2"><FileUp className="h-4 w-4" aria-hidden="true" />File with costs (optional)</span>
        <input
          type="file"
          accept=".csv,text/csv"
          disabled={loading || apply.isPending}
          onChange={(event) => { void onFile(event.target.files?.[0]); event.target.value = ''; }}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        />
        <span className="mt-1 block text-xs font-normal text-slate-500">
          {fileName ? `Using ${fileName} and the products in the app.` : 'A CSV with the product code, name and cost in USD. Without a file, only products already in the app are used.'}
        </span>
      </label>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {loading && <p role="status" className="text-sm text-slate-500">Looking for matching products…</p>}
      {preview && !loading && <>
        <p role="status" className="text-sm text-slate-700">
          <strong>{preview.counts.missing}</strong> products have no cost: <strong>{preview.counts.matched}</strong> matched, <strong>{preview.counts.check}</strong> to check, <strong>{preview.counts.notFound}</strong> with no match.
          {preview.counts.otherCurrency > 0 && ` ${preview.counts.otherCurrency} are priced in LBP and are left out.`}
          {preview.counts.fileWithoutCost > 0 && ` ${preview.counts.fileWithoutCost} rows in the file have no cost.`}
        </p>
        {preview.rows.length > 0 && <div className="max-h-[50vh] overflow-auto rounded-lg border border-slate-200">
          <table className="min-w-full text-left text-sm">
            <thead className="sticky top-0 bg-slate-100 text-xs font-semibold text-slate-700">
              <tr>
                <th className="px-3 py-2"><input
                  type="checkbox"
                  aria-label="Select all matched products"
                  checked={matchedIds.length > 0 && matchedIds.every((id) => choices[id])}
                  disabled={!matchedIds.length}
                  onChange={(event) => setChoices((current) => event.target.checked
                    ? { ...initialCostChoices(preview), ...current }
                    : Object.fromEntries(Object.entries(current).filter(([id]) => !matchedIds.includes(id))))}
                /></th>
                <th className="px-3 py-2">Product</th><th className="px-3 py-2">Cost from</th><th className="px-3 py-2">Cost USD</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {preview.rows.map((row) => {
                const chosen = row.options.find((option) => option.costUsd === choices[row.productId]) ?? row.options[0];
                return <tr key={row.productId} className={row.status === 'CHECK' ? 'bg-amber-50/60' : ''}>
                  <td className="px-3 py-2"><input
                    type="checkbox"
                    aria-label={`Fill cost for ${row.name}`}
                    checked={Boolean(choices[row.productId])}
                    onChange={(event) => choose(row, event.target.checked ? chosen.costUsd : null)}
                  /></td>
                  <td className="px-3 py-2"><span className="block" dir="auto">{row.name}</span><span className="text-xs text-slate-500">{row.code}</span></td>
                  <td className="px-3 py-2">
                    <span className="block" dir="auto">{chosen.name}</span>
                    <span className="text-xs text-slate-500">{chosen.code} · {chosen.origin === 'CSV' ? 'File' : 'App'}</span>
                    {row.reason && <span className="block text-xs font-semibold text-amber-800">{REASONS[row.reason]}</span>}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{row.options.length > 1
                    ? <select
                        aria-label={`Cost for ${row.name}`}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1"
                        value={choices[row.productId] ?? ''}
                        onChange={(event) => choose(row, event.target.value || null)}
                      >
                        <option value="">Choose…</option>
                        {row.options.map((option) => <option key={option.costUsd} value={option.costUsd}>{option.costUsd}</option>)}
                      </select>
                    : chosen.costUsd}</td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>}
      </>}
    </div>
  </Modal>;
};

import React, { FormEvent, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { ArrowLeft, ClipboardCheck, ShieldCheck, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, Card, CardHeader, PageHeader, Pagination, TablePanel, TableToolbar, buttonClasses } from '../../components/ui';
import { InventoryOnboardingOutcome, InventoryOnboardingPreview } from '../../features/inventory/components/InventoryOnboardingPreview';
import { InventoryOnboardingTable } from '../../features/inventory/components/InventoryOnboardingTable';
import { useBatchOnboarding, usePendingOnboarding } from '../../features/inventory/hooks/useInventory';
import type {
  BatchOnboardingDryRunResult,
  BatchOnboardingWriteResult,
  BatchOpeningCountItem,
  OnboardingWorklistItem,
} from '../../features/inventory/types/inventory.types';
import {
  addOnboardingSelection,
  buildOnboardingItems,
  onboardingItemsSignature,
  onboardingPreviewMatches,
  onboardingSelectionCounts,
  OnboardingInputIssue,
  OnboardingSelection,
  removeOnboardingSelection,
  setAllOnboardingCountsToZero,
  updateOnboardingSelection,
  validateOnboardingSelection,
} from '../../features/inventory/utils/onboarding-batch';
import { StockScopeNote, useStockBranch } from '../../features/inventory/components/BranchStock';
import { useAuth } from '../../hooks/useAuth';
import { PlaceField, usePlaceChoice, usePlaces } from '../../features/inventory/warehouses/places';

interface PreviewSnapshot {
  result: BatchOnboardingDryRunResult;
  items: BatchOpeningCountItem[];
  signature: string;
  /** A preview belongs to the branch it was asked for; it must not survive a switch. */
  branchId: string | undefined;
}

export const InventoryOnboardingPage: React.FC = () => {
  const { user } = useAuth();
  const scope = useStockBranch();
  const [search, setSearch] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [selection, setSelection] = useState<OnboardingSelection>(() => new Map());
  const [selectionMessage, setSelectionMessage] = useState('');
  const [issues, setIssues] = useState<OnboardingInputIssue[]>([]);
  const [preview, setPreview] = useState<PreviewSnapshot | null>(null);
  const [serverError, setServerError] = useState('');
  const [writeResult, setWriteResult] = useState<BatchOnboardingWriteResult | null>(null);
  const [resultNames, setResultNames] = useState<Map<string, string>>(() => new Map());
  const worklist = usePendingOnboarding({ search, includeArchived, page, pageSize }, scope.canWrite);
  const previewMutation = useBatchOnboarding();
  const writeMutation = useBatchOnboarding();
  // One preview or save at a time, however fast the button is pressed.
  const busy = useRef(false);
  useEffect(() => { setSelection(new Map()); setPreview(null); setWriteResult(null); setServerError(''); }, [scope.branchId]);
  const places = usePlaces(scope.branchId, scope.canWrite && user?.role === 'ADMIN');
  const [place, setPlace] = usePlaceChoice(scope.branchId);
  const placeUnknown = places.blocked || places.gone(place);
  const counts = onboardingSelectionCounts(selection);
  const invalidIds = new Set(issues.map((issue) => issue.productId));
  const currentPreview = preview && preview.branchId === scope.branchId && onboardingPreviewMatches(selection, preview.signature, place) ? preview : null;
  const totalPages = worklist.data?.pagination.totalPages;
  if (totalPages !== undefined && page > Math.max(1, totalPages)) setPage(Math.max(1, totalPages));

  const invalidatePreview = () => {
    setPreview(null);
    setServerError('');
    setWriteResult(null);
  };

  const changeSelection = (next: OnboardingSelection) => {
    setSelection(next);
    setIssues([]);
    setSelectionMessage('');
    invalidatePreview();
  };

  const toggle = (product: OnboardingWorklistItem, selected: boolean) => {
    if (!selected) {
      changeSelection(removeOnboardingSelection(selection, product.productId));
      return;
    }
    const next = addOnboardingSelection(selection, product);
    if (next.capped) {
      setSelectionMessage('A batch can contain at most 100 products');
      return;
    }
    changeSelection(next.selection);
  };

  const previewBatch = async () => {
    const nextIssues = validateOnboardingSelection(selection);
    setIssues(nextIssues);
    setServerError('');
    setWriteResult(null);
    if (nextIssues.length || selection.size === 0 || placeUnknown || busy.current) return;
    busy.current = true;
    const branchId = scope.branchId;
    const items = buildOnboardingItems(selection, place);
    try {
      const result = await previewMutation.mutateAsync({ dryRun: true, items });
      if (!result.dryRun) throw new Error('Expected a dry-run response');
      setPreview({ result, items, signature: onboardingItemsSignature(items), branchId });
    } catch (error) {
      setPreview(null);
      setServerError(messageFrom(error, 'Preview failed'));
    } finally {
      busy.current = false;
    }
  };

  const submitBatch = async (event: FormEvent) => {
    event.preventDefault();
    if (!currentPreview || placeUnknown || busy.current) return;
    const currentSignature = onboardingItemsSignature(buildOnboardingItems(selection, place));
    if (currentSignature !== currentPreview.signature) {
      invalidatePreview();
      setServerError('The batch changed. Preview it again');
      return;
    }
    setServerError('');
    busy.current = true;
    try {
      const result = await writeMutation.mutateAsync({
        dryRun: false, items: currentPreview.items,
      });
      if (result.dryRun) throw new Error('Expected a write response');
      setResultNames(new Map([...selection].map(([id, entry]) => [id, entry.product.name])));
      setWriteResult(result);
      setSelection(new Map());
      setIssues([]);
      setPreview(null);
      setSelectionMessage('');
    } catch (error) {
      setServerError(messageFrom(error, 'Batch onboarding failed'));
    } finally {
      busy.current = false;
    }
  };

  const header = <PageHeader
    title="Inventory Onboarding"
    icon={<ClipboardCheck />}
    description="Physically count each selected product before previewing"
    actions={<Link to="/inventory" className={buttonClasses('secondary')}><ArrowLeft className="h-4 w-4" aria-hidden="true" />Inventory</Link>}
  />;
  if (!scope.canWrite) return <div className="space-y-5">{header}<StockScopeNote /></div>;
  if (user?.role !== 'ADMIN') return <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-amber-900">Administrators only</div>;

  const nameFor = (productId: string) => selection.get(productId)?.product.name ?? resultNames.get(productId) ?? productId;
  return <div className="space-y-5">
    {header}
    <StockScopeNote />

    {writeResult && <InventoryOnboardingOutcome result={writeResult} nameFor={nameFor} />}

    <TablePanel
      toolbar={<div className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-bold text-slate-900">1. Count the products</h2>
          <p className="text-sm font-semibold tabular-nums text-slate-600">{`${worklist.data?.pagination.totalItems ?? 0} waiting`}</p>
        </div>
        <TableToolbar
          search={{ value: search, label: 'Search onboarding products', placeholder: 'Name, SKU, barcode, model or brand', onChange: (value) => { setSearch(value); setPage(1); } }}
          actions={<>
            <select aria-label="Onboarding filter" className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm" value="never" onChange={() => undefined}><option value="never">Never onboarded</option></select>
            <label className="flex h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm"><input type="checkbox" checked={includeArchived} onChange={(event) => { setIncludeArchived(event.target.checked); setPage(1); }} />Include archived</label>
            <label className="text-sm text-slate-600">Rows<select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }} className="ms-2 h-9 rounded-lg border border-slate-300 bg-white px-2"><option value="25">25</option><option value="50">50</option><option value="100">100</option></select></label>
          </>}
          onRefresh={() => { void worklist.refetch(); }}
        />
      </div>}
      footer={<Pagination currentPage={page} totalPages={totalPages ?? 1} onPageChange={setPage} />}
    >
      {worklist.isError ? <p role="alert" className="p-8 text-center text-red-700">Unable to load onboarding products</p> : <InventoryOnboardingTable items={worklist.data?.items ?? []} selection={selection} invalidProductIds={invalidIds} loading={worklist.isLoading} onToggle={toggle} onCountChange={(id, count) => changeSelection(updateOnboardingSelection(selection, id, { count }))} onNoteChange={(id, note) => changeSelection(updateOnboardingSelection(selection, id, { note }))} onRemove={(id) => changeSelection(removeOnboardingSelection(selection, id))} />}
    </TablePanel>

    <Card>
      <CardHeader title="2. Check the selection" />
      <div className="space-y-3">
        {(places.has || places.failed || places.gone(place)) && <PlaceField places={places} value={place} onChange={(next) => { setPlace(next); invalidatePreview(); }} label="Count into" hint="Applies to every product in this batch" className="max-w-xs" />}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="font-semibold tabular-nums">{`${counts.selected} selected · ${counts.entered} counts entered · ${counts.incomplete} incomplete`}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={!selection.size} onClick={() => { if (window.confirm(`Set counts to zero for ${selection.size} selected products?`)) changeSelection(setAllOnboardingCountsToZero(selection)); }}>Set all selected to 0</Button>
            <Button disabled={!selection.size || placeUnknown} isLoading={previewMutation.isPending} onClick={previewBatch}>{previewMutation.isPending ? 'Previewing…' : 'Preview batch'}</Button>
          </div>
        </div>
        {selectionMessage && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{selectionMessage}</p>}
        {selection.size > 0 && <div className="flex flex-wrap gap-2">{[...selection].map(([id, entry]) => <button key={id} type="button" aria-label={`Remove ${entry.product.name}`} onClick={() => changeSelection(removeOnboardingSelection(selection, id))} className="user-text inline-flex max-w-64 items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-xs" dir="auto"><span className="truncate">{entry.product.name}</span><X className="h-3 w-3 shrink-0" aria-hidden="true" /></button>)}</div>}
        {issues.length > 0 && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3"><p className="font-semibold text-red-800">Fix invalid or blank counts before preview</p><ul className="mt-2 space-y-1 text-sm text-red-700">{issues.map((issue) => <li key={issue.productId}><button type="button" className="underline" dir="auto" onClick={() => document.getElementById(`opening-count-${issue.productId}`)?.focus()}>{issue.name}</button> — {issue.message}</li>)}</ul></div>}
      </div>
    </Card>

    {currentPreview && <InventoryOnboardingPreview result={currentPreview.result} nameFor={nameFor} />}
    {serverError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" dir="auto">{serverError}</p>}

    {currentPreview && <Card>
      <form onSubmit={submitBatch} className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-brand-700" aria-hidden="true" />
          <div><h2 className="font-bold">3. Confirm batch</h2><p className="text-sm text-slate-600">Opening counts will be recorded for <bdi className="font-semibold">{scope.selectedBranch?.name}</bdi></p></div>
        </div>
        <Button type="submit" isLoading={writeMutation.isPending} disabled={currentPreview.result.valid.length === 0 || placeUnknown}>{writeMutation.isPending ? 'Submitting…' : `Submit ${currentPreview.result.valid.length} products`}</Button>
      </form>
    </Card>}
  </div>;
};

export function messageFrom(error: unknown, fallback: string): string {
  return axios.isAxiosError(error) ? error.response?.data?.error?.message ?? fallback : fallback;
}

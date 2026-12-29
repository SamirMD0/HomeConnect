import { productsApi } from '../api/products.api';
import { displayModel } from '../../../../../shared/product-model';
import { branchCount, heldIn, importStock } from '../importStock';
import React, { useContext, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertTriangle, CheckCircle2, FileUp, X } from 'lucide-react';
import { AddCategory } from '../../categories/AddCategory';
import { CategorySelect } from '../../categories/CategorySelect';
import { BrandCombobox } from './BrandCombobox';
import type { ImportRowEdit } from '../types/product.types';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { BranchScopeContext } from '../../branches/scope/BranchScopeProvider';
import { PlaceField, usePlaceChoice, usePlaces } from '../../inventory/warehouses/places';
import { useCategories } from '../../categories/categories';
import type { Category } from '../../categories/categories';
import {
  useCommitProductImport,
  useCreateProductImport,
  useUpdateProductImport,
  useProductBrands,
} from '../hooks/useProducts';
import type {
  ProductImportDecision,
  ProductImportPreview,
  ProductImportPreviewRow,
} from '../types/product.types';
import { productCategoryGroup } from '../../../../../shared/product-category-detection';

interface ProductCsvImportDialogProps {
  open: boolean;
  onClose: () => void;
}

const control =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20';
export const ALL_BRANDS_VALUE = '__ALL_BRANDS__';
export const importCategoryGroups = (preview: ProductImportPreview) => {
  if (!preview.rows?.length) return preview.categoryGroups ?? [];
  const groups = new Map<string, ReturnType<typeof productCategoryGroup>>();
  for (const row of preview.rows) {
    const group = productCategoryGroup(row);
    const known = groups.get(group.key);
    // Rows of one CSV category may guess different types from their names:
    // keep every guess, after the file's own names.
    if (known?.candidates && group.candidates)
      known.candidates = [...new Set([...known.candidates, ...group.candidates])];
    else if (!known) groups.set(group.key, group);
  }
  return [...groups.values()];
};

export function importFamilySections(preview: ProductImportPreview) {
  const families = new Map<
    string,
    Map<string, ReturnType<typeof productCategoryGroup> & { rowCount: number }>
  >();
  for (const row of preview.rows) {
    const group = productCategoryGroup(row);
    const family = group.family ?? group.sourceFamily ?? 'Needs classification';
    const groups = families.get(family) ?? new Map();
    groups.set(group.key, { ...group, rowCount: (groups.get(group.key)?.rowCount ?? 0) + 1 });
    families.set(family, groups);
  }
  return [...families].map(([family, groups]) => ({ family, groups: [...groups.values()] }));
}

export function suggestedCategoryMappings(preview: ProductImportPreview, categories: Category[]) {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const normalize = (name?: string | null) => name?.trim().toLocaleUpperCase('en-US');
  /** Names above a category, nearest first: [sub-family, family] or [family]. */
  const above = (category: Category) => {
    const names: Array<string | undefined> = [];
    for (let parent = byId.get(category.parentId ?? ''); parent && names.length < 3; parent = byId.get(parent.parentId ?? ''))
      names.push(normalize(parent.name));
    return names;
  };
  return Object.fromEntries(
    importCategoryGroups(preview).flatMap((group) => {
      if (!group.suggestedCategory) return [];
      if (group.candidates?.length) {
        // Organized CSV: try the file's category, then its sub-family, then its
        // family, then the type guessed from the name. A name shared by several
        // app categories prefers the file's own family › sub-family › category path,
        // then the one under the file's own family.
        const path = (group.path ?? '').split(' › ').map(normalize);
        const exact = path.length > 1
          ? categories.find((category) => {
              if (!category.assignable || normalize(category.name) !== path[path.length - 1]) return false;
              const [subFamily, family] = above(category);
              // A category named like its sub-family is written once in the path.
              return family === path[0] && subFamily === (path.length > 2 ? path[1] : path[path.length - 1]);
            })
          : undefined;
        if (exact) return [[group.key, exact.id]];
        for (const candidate of group.candidates) {
          const named = categories.filter(
            (category) => category.assignable && normalize(category.name) === normalize(candidate)
          );
          const match =
            named.find((category) => above(category).includes(normalize(group.sourceFamily))) ?? (named.length === 1 ? named[0] : undefined);
          if (match) return [[group.key, match.id]];
        }
        return [];
      }
      const family = productCategoryGroup({
        family: '',
        productType: group.suggestedCategory,
      }).family;
      const match = categories.find(
        (category) =>
          category.assignable &&
          normalize(category.name) === normalize(group.suggestedCategory) &&
          above(category).includes(normalize(family ?? undefined))
      );
      return match ? [[group.key, match.id]] : [];
    })
  );
}

/** Takes the file's quantity for a linked product: a new count, or a changed one where this branch already counted it. */
export const withFileQuantity = (row: ProductImportPreviewRow, decision: ProductImportDecision, branchId?: string): ProductImportDecision =>
  decision.action === 'MERGE' && decision.targetProductId && decision.inventoryAction === 'OPEN_BRANCH' && branchCount(row, decision, branchId)
    ? { ...decision, inventoryAction: 'RECONCILE' }
    : decision;

/** The preview's own suggestions: take the quantity of an existing product, combine repeated codes, add look-alikes as new. */
export function suggestedImportDecisions(preview: ProductImportPreview, branchId?: string): Record<number, ProductImportDecision> {
  return Object.fromEntries(
    preview.rows.flatMap((row) =>
      row.suggestedDecision ? [[row.rowNumber, withFileQuantity(row, { rowNumber: row.rowNumber, ...row.suggestedDecision }, branchId)]] : []
    )
  );
}

/** Only a new product takes the file's category; an existing one keeps its own unless the admin ticks "category". */
export const takesFileCategory = (decision?: ProductImportDecision) =>
  !decision || decision.action === 'CREATE' || (decision.action === 'MERGE' && Boolean(decision.mergeFields?.includes('category')));

/** An invalid row never blocks the import once it is excluded or its quantity typed. */
export function invalidRowResolved(row: ProductImportPreviewRow, decision?: ProductImportDecision) {
  if (decision?.action === 'EXCLUDE') return true;
  return Boolean(row.quantityFixable && decision?.quantity !== undefined && decision.quantity >= 0);
}

export function retainDecisions(before: ProductImportPreview, after: ProductImportPreview, decisions: Record<number, ProductImportDecision>, branchId?: string) {
  const next = suggestedImportDecisions(after, branchId);
  const byNumber = new Map(after.rows.map(row => [row.rowNumber, row]));
  const previous = new Map(before.rows.map(row => [row.rowNumber, row]));
  for (const row of after.rows) {
    const old = previous.get(row.rowNumber);
    const choice = decisions[row.rowNumber];
    if (!choice || !old) continue;
    const combined = choice.targetRowNumber && byNumber.get(choice.targetRowNumber);
    if (choice.action === 'EXCLUDE' ||
        (choice.action === 'CREATE' && row.status === 'CONFLICT' && validProductImportDecision(row, choice) &&
          old.description === row.description && old.brand === row.brand && old.model === row.model) ||
        (choice.action === 'COMBINE' && combined && combined.externalCode.trim().toLowerCase() === row.externalCode.trim().toLowerCase()) ||
        (choice.action === 'MERGE' && row.matches.some(m => m.id === choice.targetProductId)) ||
        (choice.action === 'COMBINE' && row.similarRows?.some(r => r.rowNumber === choice.targetRowNumber)) ||
        JSON.stringify(old) === JSON.stringify(row)) next[row.rowNumber] = choice;
  }
  return next;
}

export const ProductCsvImportDialog: React.FC<ProductCsvImportDialogProps> = ({
  open,
  onClose,
}) => {
  const categories = useCategories();
  const branchScope = useContext(BranchScopeContext);
  const branch = branchScope?.selectedBranch;
  const brands = useProductBrands();
  const createImport = useCreateProductImport();
  const updateImport = useUpdateProductImport();
  const commitImport = useCommitProductImport();
  const [file, setFile] = useState<File | null>(null);
  const [brand, setBrand] = useState(ALL_BRANDS_VALUE);
  const [sourceSystem, setSourceSystem] = useState('legacy-inventory');
  const [preview, setPreview] = useState<ProductImportPreview | null>(null);
  const [mappings, setMappings] = useState<Record<string, string | null>>({});
  const [classificationDirty, setClassificationDirty] = useState(false);
  const [decisions, setDecisions] = useState<Record<number, ProductImportDecision>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const places = usePlaces(branchScope?.selectedBranch?.id, open);
  const [place, setPlace] = usePlaceChoice(branchScope?.selectedBranch?.id);
  const placeUnknown = places.blocked || places.gone(place);

  const [edits, setEdits] = useState<Record<number, ImportRowEdit>>({});
  const [selected, setSelected] = useState<number[]>([]);
  const [filterBrand, setFilterBrand] = useState('');
  const [status, setStatus] = useState('');
  const [bulkBrand, setBulkBrand] = useState('');
  const [find, setFind] = useState('');
  const [replacement, setReplacement] = useState('');
  const values = (row: ProductImportPreviewRow) => ({
    name: row.description, model: row.model ?? row.externalCode, brand: row.brand ?? null,
    ...edits[row.rowNumber],
  });
  const statusLabel = (row: ProductImportPreviewRow) => row.status === 'INVALID' ? 'Has an error'
    : row.status === 'READY' || decisions[row.rowNumber]?.action === 'CREATE' ? 'New product'
    : decisions[row.rowNumber]?.action === 'MERGE' && decisions[row.rowNumber].targetProductId ? 'Existing product' : 'Needs review';
  const visible = (preview?.rows ?? []).filter(row => (!status || statusLabel(row) === status) &&
    (!filterBrand || (row.brand || '__none__') === filterBrand));
  const editRows = (ids: number[], change: (row: ProductImportPreviewRow) => Partial<ImportRowEdit>) => {
    const next = { ...edits };
    const chosen = new Set(ids);
    for (const row of preview?.rows ?? []) {
      if (chosen.has(row.rowNumber)) next[row.rowNumber] = { ...next[row.rowNumber], rowNumber: row.rowNumber, ...change(row) };
    }
    setEdits(next);
    setClassificationDirty(true);
  };
  const reset = () => {
    setEdits({}); setSelected([]); setFilterBrand(''); setStatus('');
    setBulkBrand(''); setFind(''); setReplacement('');
    setFile(null);
    setBrand(ALL_BRANDS_VALUE);
    setSourceSystem('legacy-inventory');
    setPreview(null);
    setMappings({});
    setDecisions({});
    setError('');
    setClassificationDirty(false);
    setPlace('');
  };
  const close = () => {
    if (!refreshing && !createImport.isPending && !updateImport.isPending && !commitImport.isPending) {
      reset();
      onClose();
    }
  };

  const upload = async () => {
    if (!file) {
      setError('Choose a CSV file first.');
      return;
    }
    setError('');
    try {
      const data = await createImport.mutateAsync({
        fileName: file.name,
        csvText: await file.text(),
        sourceSystem,
        brand,
      });
      const available = (await categories.refetch()).data ?? categories.data ?? [];
      const suggested = suggestedCategoryMappings(data, available);
      const analyzed = await updateImport.mutateAsync({ id: data.id, categoryMappings: suggested, ...(data.updatedAt && { updatedAt: data.updatedAt }) });
      setPreview(analyzed);
      setMappings(suggested);
      setDecisions(suggestedImportDecisions(analyzed, branch?.id));
      setClassificationDirty(false);
    } catch (cause) {
      setError(messageOf(cause));
    }
  };

  const analyze = async () => {
    if (!preview) return;
    // Save partial drafts too. Missing categories still block the final import.
    setError('');
    try {
      const data = await updateImport.mutateAsync({ id: preview.id, categoryMappings: mappings, rowEdits: Object.values(edits), updatedAt: preview.updatedAt });
      setPreview(data);
      setDecisions(current => retainDecisions(preview, data, current, branch?.id));
      setEdits({});
      setClassificationDirty(false);
    } catch (cause) {
      setError(messageOf(cause));
    }
  };

  const stock = React.useMemo(() => importStock(preview?.rows ?? [], decisions, branch?.id, place), [preview, decisions, branch?.id, place]);
  const intoWarehouse = place ? { id: place, name: places.name(place) } : null;
  const setAllStock = (useFile: boolean) => {
    const next = { ...decisions };
    for (const row of preview?.rows ?? []) {
      const decision = next[row.rowNumber];
      if (decision?.action !== 'MERGE' || !decision.targetProductId) continue;
      next[row.rowNumber] = { ...decision, placeUnassignedIn: undefined, inventoryAction: !useFile ? 'KEEP' :
        branchCount(row, decision, branch?.id) ? 'RECONCILE' : 'OPEN_BRANCH' };
    }
    setDecisions(next);
  };
  const conflictRows = preview?.rows.filter((row) => row.status === 'CONFLICT') ?? [];
  const invalidRows = preview?.rows.filter((row) => row.status === 'INVALID') ?? [];
  const hasPendingCategoryMappings =
    classificationDirty ||
    conflictRows.some((row) => takesFileCategory(decisions[row.rowNumber]) && row.conflicts.some((conflict) => conflict.kind === 'CATEGORY'));
  const classified = preview && { ...preview, rows: preview.rows.filter((row) => takesFileCategory(decisions[row.rowNumber])) };
  const allConflictsResolved =
    !hasPendingCategoryMappings &&
    conflictRows.every((row) => validProductImportDecision(row, decisions[row.rowNumber]));
  const invalidResolved = invalidRows.every((row) =>
    invalidRowResolved(row, decisions[row.rowNumber])
  );
  const canCommit = Boolean(!stock.pendingPlacement.length && !refreshing && preview && invalidResolved && allConflictsResolved && (!branchScope || branchScope.selectedBranch) && !placeUnknown);
  const rowError = /^Row (\d+): ([\s\S]+)$/.exec(error);
  const errorRow = rowError && conflictRows.some((row) => row.rowNumber === Number(rowError[1])) ? Number(rowError[1]) : null;
  useEffect(() => {
    if (errorRow !== null) document.getElementById(`import-row-${errorRow}`)?.scrollIntoView?.({ block: 'center' });
  }, [errorRow, error]);

  const commit = async () => {
    if (!preview || !canCommit) return;
    setError('');
    try {
      const result = await commitImport.mutateAsync({
        id: preview.id,
        ...(place && { warehouseId: place }),
        decisions: preview.rows.flatMap(row => {
          const decision = decisions[row.rowNumber];
          if (!decision) return [];
          if (decision.action !== 'MERGE' || !decision.inventoryAction || decision.inventoryAction === 'KEEP' || !branch) return [decision];
          const match = row.matches.find(m => m.id === decision.targetProductId);
          const counted = branchCount(row, decision, branch.id);
          if (counted && decision.inventoryAction === 'OPEN_BRANCH') return [{ ...decision, inventoryAction: 'KEEP' as const }];
          return [{ ...decision, expectedStock: {
            branchId: branch.id, quantity: counted?.quantity ?? 0, counted: !!counted, unassignedQuantity: match?.unassignedQuantity ?? 0,
            ...(place && { warehouseQuantity: heldIn(counted, place) }),
          } }];
        }),
      });
      toast.success(
        `Import complete: ${result.summary.created} created, ${result.summary.merged} merged` +
          (result.summary.missingEntries ? `, ${result.summary.missingEntries} Missing – to check entries` : '')
      );
      if (result.unlinked?.length) toast('CSV code stayed with its original product. No code attached for ' +
        result.unlinked.map(item => 'row ' + item.rowNumber + ' (' + item.externalCode + ')').join(', '), { duration: 15000 });
      if (result.summary.placed)
        toast(`${result.summary.placed} products had old stock in no branch. It is now counted in this branch, with the file's quantity.`, { duration: 10_000 });
      close();
    } catch (cause) {
      setError(messageOf(cause));
      const failure = (cause as { response?: { data?: { error?: { code?: string; details?: { changedRows?: { rowNumber: number }[] } } } } }).response?.data?.error;
      if (failure?.code === 'IMPORT_STOCK_CHANGED') {
        setRefreshing(true);
        setFilterBrand(''); setStatus('');
        const changed = new Set(failure.details?.changedRows?.map(item => item.rowNumber));
        try {
          const fresh = await productsApi.getImport(preview.id);
          const next = retainDecisions(preview, fresh, decisions, branch?.id);
          for (const id of changed) delete next[id];
          setPreview(fresh);
          setMappings(fresh.categoryMappings);
          setDecisions(next);
        } catch {
          setClassificationDirty(true);
          setError('Stock changed. Refresh failed. Save edits and re-check before importing.');
        } finally {
          setRefreshing(false);
        }
      }
    }
  };

  /** key is a mapping key: `row:<n>` for one product, or a category group key. */
  const chooseFamily = (key: string, familyId: string) => {
    setClassificationDirty(true);
    setMappings((current) => {
      const next = { ...current };
      if (familyId === '__none__') next[key] = null;
      else delete next[key];
      return next;
    });
  };

  const chooseCategory = (key: string, categoryId: string) => {
    setClassificationDirty(true);
    setMappings((current) => {
      const next = { ...current };
      if (categoryId) next[key] = categoryId;
      else delete next[key];
      return next;
    });
  };

  const categoryLabel = (id: string | null | undefined) => {
    const category = (categories.data ?? []).find((item) => item.id === id);
    if (!category) return 'Mapped category';
    const parent = (categories.data ?? []).find((item) => item.id === category.parentId);
    const family = (categories.data ?? []).find((item) => item.id === parent?.parentId);
    return [family?.name, parent?.name, category.name].filter(Boolean).join(' → ');
  };
  const classificationPicker = (key: string, hideLabel = false) => (
    <CategorySelect
      categories={categories.data ?? []}
      loading={categories.isLoading}
      hideLabel={hideLabel}
      value={mappings[key] ?? ''}
      emptyLabel={Object.prototype.hasOwnProperty.call(mappings, key) ? undefined : 'Choose a category'}
      onChange={(id) => (id ? chooseCategory(key, id) : chooseFamily(key, '__none__'))}
    />
  );

  return (
    <Modal
      isOpen={open}
      onClose={close}
      title="Import products from CSV"
      description="Check every row before anything is saved. A product already in the app only takes the file's quantity; its name, category and cost stay as they are."
      maxWidth="max-w-7xl"
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          {preview && (
            <Button onClick={commit} isLoading={commitImport.isPending} disabled={!canCommit}>
              Import products
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-5">
        {branchScope && (branchScope.selectedBranch
          ? <p className="text-sm text-slate-700">Stock goes to <strong dir="auto">{branchScope.selectedBranch.name}</strong>. Close this and change the branch at the top of the app if the file belongs to another one.</p>
          : <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Choose one branch at the top of the app before importing, so the stock goes to the right place.</p>)}
        {(places.has || places.failed || places.gone(place)) && <PlaceField places={places} value={place} onChange={setPlace} label="The file's quantities are in" className="max-w-sm" hint={place ? 'A quantity from the file replaces the count of this warehouse only.' : 'A quantity from the file replaces the count of the whole branch.'} />}
        {error && errorRow === null && (
          <p
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >
            {error}
          </p>
        )}
        {!preview ? (
          <section className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <label className="text-sm font-medium text-slate-700">
                CSV file
                <input
                  className={`${control} mt-1`}
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                />
              </label>
              <label className="text-sm font-medium text-slate-700">
                Brand
                <select
                  className={`${control} mt-1`}
                  value={brand}
                  onChange={(event) => setBrand(event.target.value)}
                >
                  <option value={ALL_BRANDS_VALUE}>All brands</option>
                  {[...(brands.data ?? [])]
                    .sort((left, right) => left.canonical.localeCompare(right.canonical))
                    .map((item) => (
                      <option key={item.canonical} value={item.canonical}>
                        {item.canonical}
                      </option>
                    ))}
                </select>
              </label>
              <label className="text-sm font-medium text-slate-700">
                Source system
                <input
                  className={`${control} mt-1`}
                  value={sourceSystem}
                  onChange={(event) => setSourceSystem(event.target.value)}
                />
              </label>
            </div>
            <p className="text-xs text-slate-500">
              {brand === ALL_BRANDS_VALUE
                ? 'Detect each brand from the product description. Unidentified products keep no brand.'
                : `Assign ${brand} to every product in this file.`}
            </p>
            {brands.isError && (
              <p role="alert" className="text-sm text-red-700">
                Unable to load brands.{' '}
                <button type="button" className="underline" onClick={() => brands.refetch()}>
                  Retry
                </button>
              </p>
            )}
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">
              CSV codes stay linked to products. You can change the model after reading the file.
            </div>
            <Button
              icon={<FileUp />}
              onClick={upload}
              isLoading={createImport.isPending || updateImport.isPending}
              disabled={!file || !brand.trim() || !sourceSystem.trim()}
            >
              Read CSV
            </Button>
          </section>
        ) : (
          <>
            <ImportSummary preview={preview} saved={stock.saved} skipped={stock.skipped} />
            <div className="flex flex-wrap gap-2">
              {!!stock.pendingPlacement.length && <div className="flex w-full flex-wrap items-center gap-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                {stock.pendingPlacement.length === 1 ? 'One row has' : stock.pendingPlacement.length + ' rows have'} unassigned units. Place them here before applying CSV counts, or keep current stock.
                <Button variant="secondary" disabled={!branch || refreshing || commitImport.isPending} onClick={() => {
                  const next = { ...decisions };
                  for (const id of stock.pendingPlacement) next[id] = { ...next[id], placeUnassignedIn: branch?.id };
                  setDecisions(next);
                }}>Place unassigned stock for all pending rows in {branch?.name}</Button>
              </div>}
              <Button variant="secondary" disabled={refreshing || commitImport.isPending} onClick={() => setAllStock(true)}>Use CSV quantity for all</Button>
              <Button variant="secondary" disabled={refreshing || commitImport.isPending} onClick={() => setAllStock(false)}>Keep current stock for all</Button>
              <p className="w-full text-xs text-slate-600">Applies to linked products across all filters. CSV quantities replace {intoWarehouse ? <>the count of <bdi>{intoWarehouse.name}</bdi> only, not of the whole branch</> : 'the branch count'}.</p>
            </div>
            {stock.omitted.length > 0 && <section className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <strong>CSV quantity will not be saved for {stock.omitted.length} matched {stock.omitted.length === 1 ? 'row' : 'rows'}</strong>
              <ul className="max-h-36 overflow-auto">{stock.omitted.map(row => <li key={row.rowNumber}>Row {row.rowNumber} · {row.externalCode} · {row.description} ({row.missingQuantity ? -row.missingQuantity : decisions[row.rowNumber]?.quantity ?? row.quantity})</li>)}</ul>
            </section>}
            {preview.previousCommittedImport && (
              <p className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />A file with the same contents
                was committed before. This draft is still reviewed normally; nothing is silently
                skipped.
              </p>
            )}

            <section className="rounded-xl border border-slate-200 p-4">
              <div className="mb-3">
                <h3 className="font-bold text-slate-800">Families and categories</h3>
                <p className="text-xs text-slate-500">
                  Detected categories are assigned automatically under their logical family.
                  Classify only the unidentified products below. Products already in the app
                    keep their own category.
                </p>
              </div>
              <div className="space-y-5">
                {importFamilySections(classified!)
                  .filter(({ family }) => family !== 'Needs classification')
                  .map(({ family, groups }) => (
                    <fieldset key={family} className="rounded-lg border border-slate-200 p-3">
                      <legend className="px-1 text-sm font-semibold text-slate-800">
                        {family}
                      </legend>
                      <div className="grid gap-3 md:grid-cols-2">
                        {groups.map((group) => (
                          <div
                            key={group.key}
                            className="rounded-md bg-slate-50 p-3 text-sm text-slate-700"
                          >
                            <p className="font-medium">
                              {group.label}{' '}
                              <span className="text-xs font-normal text-slate-500">
                                ({group.rowCount} products)
                              </span>
                            </p>
                            {group.path && (
                              <p className="text-xs text-slate-500">File: {group.path}</p>
                            )}
                            {mappings[group.key] ? (
                              <p className="mt-1 text-xs text-emerald-700">
                                → {categoryLabel(mappings[group.key])}
                              </p>
                            ) : Object.prototype.hasOwnProperty.call(mappings, group.key) ? (
                              <p className="mt-1 text-xs text-slate-500">Uncategorized</p>
                            ) : (
                              <div className="mt-2">
                                <p className="mb-1 text-xs text-amber-800">
                                  No matching category. Choose one for these products, or leave them
                                  uncategorized.
                                </p>
                                {classificationPicker(group.key)}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </fieldset>
                  ))}
              </div>
              {classified!.rows.some((row) => !productCategoryGroup(row).suggestedCategory) && (
                <div className="mt-5 space-y-3">
                  <h4 className="font-semibold text-slate-800">Products needing classification</h4>
                  {classified!.rows
                    .filter((row) => !productCategoryGroup(row).suggestedCategory)
                    .map((row) => (
                      <div
                        key={row.rowNumber}
                        className="rounded-lg border border-amber-200 bg-amber-50/40 p-3"
                      >
                        <p className="mb-2 text-sm font-medium">
                          {row.externalCode} — {row.description}
                        </p>
                        {classificationPicker(`row:${row.rowNumber}`)}
                      </div>
                    ))}
                </div>
              )}
              {hasPendingCategoryMappings && (
                <Button
                  className="mt-3"
                  variant="secondary"
                  onClick={analyze}
                  isLoading={updateImport.isPending}
                >
                  Save classifications and continue
                </Button>
              )}
            </section>

            {hasPendingCategoryMappings && (
              <p className="flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                Choose a family and category for each unidentified product, or explicitly leave it
                uncategorized, then save the classifications.
              </p>
            )}

            <fieldset disabled={refreshing || updateImport.isPending || commitImport.isPending} className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <select aria-label="Filter by brand" className={control + ' max-w-48'} value={filterBrand} onChange={e => setFilterBrand(e.target.value)}>
                  <option value="">All brands</option><option value="__none__">No brand</option>
                  {[...new Set(preview.rows.map(row => row.brand))].sort().map(b => b && <option key={b}>{b}</option>)}
                </select>
                <select aria-label="Filter by status" className={control + ' max-w-40'} value={status} onChange={e => setStatus(e.target.value)}>
                  <option value="">All statuses</option>{['New product','Existing product','Needs review','Has an error'].map(label => <option key={label}>{label}</option>)}
                </select>
                <Button variant="secondary" onClick={() => setSelected(visible.map(r => r.rowNumber))}>Select all filtered</Button>
                <Button variant="secondary" icon={<X />} onClick={() => setSelected([])}>Clear selection ({selected.length})</Button>
                <Button onClick={analyze} isLoading={updateImport.isPending}>Save edits and re-check</Button>
              </div>
              {selected.length > 0 && <div className="flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 p-3 text-sm">
                <BrandCombobox label="Brand for selection" value={bulkBrand} onChange={setBulkBrand} />
                <Button variant="secondary" onClick={() => editRows(selected, () => ({ brand: bulkBrand || null }))}>Set brand</Button>
                <div className="w-64">
                  <CategorySelect
                    label="Set category for selection"
                    categories={categories.data ?? []}
                    loading={categories.isLoading}
                    value=""
                    emptyLabel="Choose a category"
                    onChange={value => {
                      setMappings({ ...mappings, ...Object.fromEntries(selected.map(id => ['row:' + id, value || null])) });
                      setClassificationDirty(true);
                    }}
                  />
                </div>
                <Button variant="secondary" onClick={() => {
                  editRows(selected, row => row.original ?? {name: row.description, model: row.externalCode, brand: row.brand});
                  const next = { ...mappings };
                  selected.forEach(id => delete next['row:' + id]);
                  setMappings(next);
                }}>Reset to CSV</Button>
                <div className="flex w-full flex-wrap gap-2">
                  <input className={control + ' max-w-48'} placeholder="Find" aria-label="Find" value={find} onChange={e => setFind(e.target.value)} />
                  <input className={control + ' max-w-48'} placeholder="Replace with" aria-label="Replace with" value={replacement} onChange={e => setReplacement(e.target.value)} />
                  {(['name','model'] as const).map(field => <Button key={field} variant="secondary" disabled={!find}
                    onClick={() => editRows(selected, row => ({ [field]: values(row)[field].split(find).join(replacement) }))}>Replace in {field}</Button>)}
                </div>
              </div>}
              <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[1050px] text-start text-sm">
                <thead className="border-b border-slate-200 text-start text-sm font-semibold text-slate-800"><tr>{['Select','CSV code','Name','Brand','Model','Category','CSV qty',branch?.name ?? 'Branch','Status'].map(h => <th scope="col" className="whitespace-nowrap px-2 py-3 text-start" key={h}>{h}</th>)}</tr></thead>
                {visible.map(row => {
                  const id = row.rowNumber;
                  const value = values(row);
                  const count = stock.details.get(id)!;
                  const group = productCategoryGroup(row);
                  const key = 'row:' + id;
                  const category = Object.prototype.hasOwnProperty.call(mappings,key) ? mappings[key] : mappings[group.key];
                  const onChange = (decision: ProductImportDecision) => setDecisions(current => ({ ...current, [id]: decision }));
                  return <tbody key={id} className="border-t border-slate-200">
                    <tr className="text-xs">
                      <td className="p-2"><input type="checkbox" aria-label={'Select row ' + id} checked={selected.includes(id)} onChange={e => setSelected(e.target.checked ? [...selected,id] : selected.filter(i => i !== id))}/></td>
                      <td className="p-2 font-semibold">{row.externalCode}<div className="font-normal text-slate-500">Row {id}</div></td>
                      <td className="w-1/4 p-1"><input aria-label={'Name ' + id} className={control} maxLength={200} value={value.name} onChange={e => editRows([id], () => ({ name: e.target.value }))}/></td>
                      <td className="w-40 p-1"><BrandCombobox label={'Brand ' + id} value={value.brand ?? ''} onChange={brand => editRows([id], () => ({ brand: brand || null }))}/></td>
                      <td className="w-40 p-1"><input aria-label={'Model ' + id} className={control} maxLength={120} value={value.model} onChange={e => editRows([id], () => ({ model: e.target.value }))}/></td>
                      <td className="w-48 p-1">{!takesFileCategory(decisions[id]) ? <span className="px-2 text-slate-500">Not changed</span> : <CategorySelect
                        label={'Category ' + id}
                        hideLabel
                        categories={categories.data ?? []}
                        loading={categories.isLoading}
                        value={category ?? ''}
                        emptyLabel={category === undefined ? 'Choose a category' : undefined}
                        onChange={next => next ? chooseCategory(key, next) : chooseFamily(key, '__none__')}
                        footer={({ parentId, close }) => <AddCategory rows={categories.data ?? []} defaultParentId={parentId} onCreated={created => { chooseCategory(key, created); close(); }} />}
                      />}</td>
                      <td className="p-2">{row.missingQuantity ? -row.missingQuantity : row.fileQuantity ?? row.quantity}</td>
                      <td className="p-2 whitespace-nowrap">{count.now} → {count.after}{count.place && intoWarehouse && <div className="whitespace-normal text-slate-500"><bdi>{intoWarehouse.name}</bdi>: {count.place.now} → {count.place.after}</div>}<div className="text-slate-500">{count.sum}</div></td>
                      <td className="p-2">{edits[id] ? 'Re-check' : statusLabel(row)}</td>
                    </tr>
                    <tr><td colSpan={9} className="px-2 pb-2">
                      {row.status === 'CONFLICT' ? <ConflictRow quantity={count.quantity} row={row} allRows={preview.rows} branch={branchScope?.selectedBranch ?? null} warehouse={intoWarehouse}
                        error={errorRow === id ? rowError?.[2] : undefined} decision={decisions[id]} onChange={onChange} />
                      : row.status === 'INVALID' ? <RowShell row={row}><p className="text-red-700">{row.quantityFixable && <>Check quantity, the file says {row.fileQuantity}. </>}{row.issues.join(' · ')}</p>
                        <InvalidRowDecision row={row} decision={decisions[id]} onChange={(decision) => onChange(withFileQuantity(row, decision, branch?.id))}/>
                        {decisions[id]?.action === 'MERGE' && decisions[id].quantity !== undefined && row.matches.filter(m => m.id === decisions[id].targetProductId).map(target =>
                          <StockQuestion key={target.id} row={row} inFile={count.quantity} target={target} branch={branch ?? null} warehouse={intoWarehouse} decision={decisions[id]} onChange={onChange} />
                        )}</RowShell>
                      : <span className="text-xs text-slate-600">{row.costMissing ? 'Cost missing' : row.costUsd} {row.reviewNotes}</span>}
                    </td></tr>
                  </tbody>;
                })}
              </table></div>
            </fieldset>
          </>
        )}
      </div>
    </Modal>
  );
};

export const ImportSummary: React.FC<{ preview: ProductImportPreview; saved: number; skipped: number }> = ({ preview, saved, skipped }) => {
  const extra: Array<[string, number, string]> = [];
  if (preview.counts.costMissing) extra.push(['Cost missing', preview.counts.costMissing, 'text-red-700']);
  if (preview.counts.needsReview) extra.push(['Needs review (file)', preview.counts.needsReview, 'text-amber-700']);
  const buckets = preview.counts.buckets;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-5">
        {([
          ['Products in file', preview.counts.total, 'text-slate-800'],
          ['Total units in file', preview.counts.quantity, 'text-slate-800'],
          ['Units to be saved', saved, 'text-emerald-700'],
          ['Units skipped', skipped, 'text-amber-700'],
          ['Missing units in file', preview.counts.missingUnits ?? 0, 'text-red-700'],
          ['New product', preview.counts.ready, 'text-emerald-700'],
          ['Existing product', preview.rows.filter(row => row.suggestedDecision?.action === 'MERGE').length, 'text-brand-700'],
          ['Needs review', preview.rows.filter(row => row.status === 'CONFLICT' && row.suggestedDecision?.action !== 'MERGE').length, 'text-amber-700'],
          ['Has an error', preview.counts.invalid, 'text-red-700'],
          ...extra,
        ] as Array<[string, number, string]>).map(([label, value, color]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
            <p className="text-sm font-medium text-slate-500">{label}</p>
            <p className={`mt-1 text-2xl font-bold tabular-nums ${color}`}>{value}</p>
          </div>
        ))}
      </div>
      {buckets && (
        <p className="text-xs text-slate-600" data-testid="import-buckets">
          Matching: <strong>{buckets.same}</strong> same product (merge suggested) ·{' '}
          <strong>{buckets.possible}</strong> possible match (added as new unless you merge) ·{' '}
          <strong>{buckets.different}</strong> look-alike but different (always new) ·{' '}
          <strong>{buckets.new}</strong> new
        </p>
      )}
    </div>
  );
};

const bucketLabel: Record<string, string> = {
  SAME: 'Same product',
  POSSIBLE: 'Possible match',
  DIFFERENT: 'Look-alike, different',
  NEW: 'New',
};

const InvalidRowDecision: React.FC<{
  row: ProductImportPreviewRow;
  decision?: ProductImportDecision;
  onChange: (decision: ProductImportDecision) => void;
}> = ({ row, decision, onChange }) => {
  const mode = decision?.action === 'EXCLUDE' ? 'EXCLUDE' : decision?.quantity !== undefined ? 'FIX' : '';
  return (
    <div className="mt-3 grid gap-3 md:grid-cols-3">
      <label className="text-xs font-medium text-slate-700">
        Resolve
        <select
          className={`${control} mt-1`}
          value={mode}
          onChange={(event) =>
            onChange(
              event.target.value === 'EXCLUDE'
                ? { rowNumber: row.rowNumber, action: 'EXCLUDE' }
                : {
                    rowNumber: row.rowNumber,
                    ...(row.suggestedDecision ?? { action: 'CREATE' as const }),
                    quantity: 0,
                  }
            )
          }
        >
          <option value="">Choose…</option>
          <option value="EXCLUDE">Exclude this row</option>
          {row.quantityFixable && <option value="FIX">Use a corrected quantity</option>}
        </select>
      </label>
      {mode === 'FIX' && (
        <label className="text-xs font-medium text-slate-700">
          Quantity
          <input
            className={`${control} mt-1`}
            type="number"
            min={0}
            step={1}
            value={decision?.quantity ?? 0}
            onChange={(event) =>
              onChange({ ...decision!, quantity: Math.max(0, Math.trunc(Number(event.target.value) || 0)) })
            }
          />
        </label>
      )}
    </div>
  );
};

const RowShell: React.FC<{ row: ProductImportPreviewRow; children?: React.ReactNode }> = ({
  row,
  children,
}) => (
  <div className="rounded-xl border border-slate-200 bg-white p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="font-semibold text-slate-900">
          {row.externalCode} — {row.description}
        </p>
        <p className="text-xs text-slate-500">
          Row {row.rowNumber} · {row.family} · Brand {row.brand ?? 'not identified'} · Qty{' '}
          {row.missingQuantity ? `−${row.missingQuantity}` : row.fileQuantity ?? row.quantity}
          {!row.costMissing && <> · Cost {row.costUsd ?? 'not supplied'}</>}
        </p>
        <div className="mt-1 flex flex-wrap gap-2 text-xs">
          {!!row.missingQuantity && (
            <span className="rounded bg-red-100 px-2 py-0.5 font-semibold text-red-700" title="Sold in the old system but never entered. The product starts with 0 sellable units; an admin checks and closes the Missing entry.">
              Missing – to check: {row.missingQuantity} · starts at 0
            </span>
          )}
          {row.costMissing && (
            <span className="rounded bg-red-100 px-2 py-0.5 font-semibold text-red-700">
              Cost missing
            </span>
          )}
          {row.matchBucket && row.matchBucket !== 'NEW' && (
            <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">
              {bucketLabel[row.matchBucket]}
            </span>
          )}
          {row.reviewStatus && /review/i.test(row.reviewStatus) && (
            <span className="rounded bg-amber-100 px-2 py-0.5 text-amber-800">
              {row.reviewStatus}
              {row.reviewNotes ? `: ${row.reviewNotes}` : ''}
            </span>
          )}
        </div>
        {!!row.differentFrom?.length && (
          <p className="mt-1 text-xs text-slate-500">
            Looks like{' '}
            {row.differentFrom
              .slice(0, 2)
              .map((item) => `${item.label} (${item.reasons.join('; ')})`)
              .join(', ')}
            , but it is a different product.
          </p>
        )}
      </div>
      {row.status === 'READY' && (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700">
          <CheckCircle2 className="h-4 w-4" />
          New product
        </span>
      )}
    </div>
    {children && <div className="mt-3">{children}</div>}
  </div>
);

/** Asks, beside the product, what to do with its stock in the selected branch. */
const StockQuestion: React.FC<{
  row: ProductImportPreviewRow;
  inFile: number;
  target: ProductImportPreviewRow['matches'][number];
  branch: { id: string; name: string } | null;
  /** Where the file's stock stands, when not the shop floor. */
  warehouse: { id: string; name: string } | null;
  decision: ProductImportDecision;
  onChange: (decision: ProductImportDecision) => void;
}> = ({ row, inFile, target, branch, warehouse, decision, onChange }) => {
  const here = target.branchStock?.find((stock) => stock.branchId === branch?.id);
  const counted = Boolean(here?.counted);
  const old = counted ? here!.quantity : target.unassignedQuantity ?? 0;
  const held = warehouse ? heldIn(here, warehouse.id) : 0;
  const branchName = branch?.name ?? 'this branch';
  const countAction = counted ? 'RECONCILE' : 'OPEN_BRANCH';
  const needsPlacement = !counted && old > 0;
  const chosen = decision.action === 'EXCLUDE' ? 'SKIP'
    : decision.inventoryAction === 'RECONCILE' || (!counted && decision.inventoryAction === 'OPEN_BRANCH') ? needsPlacement && decision.placeUnassignedIn !== branch?.id ? 'PENDING' : 'COUNT' : 'KEEP';
  const merge = (inventoryAction: ProductImportDecision['inventoryAction']) =>
    onChange({ ...decision, action: 'MERGE', targetProductId: target.id, inventoryAction,
      ...(needsPlacement && { placeUnassignedIn: inventoryAction === 'KEEP' ? undefined : branch?.id }) });
  const options: Array<[string, string, () => void]> = [
    ['COUNT', counted ? warehouse ? `Change ${warehouse.name} to ${inFile} (branch ${old - held + inFile})` : `Change to ${inFile}` : needsPlacement ? `Place ${old} unassigned here and count ${inFile}` : `Count it: ${inFile}`, () => merge(countAction)],
    ['KEEP', counted ? `Keep ${old}` : old ? `Don't count, leave ${old}` : "Don't count", () => merge('KEEP')],
    ['SKIP', 'Skip this product', () => onChange({ rowNumber: row.rowNumber, action: 'EXCLUDE' })],
  ];
  return (
    <div className="mb-3 rounded-lg border border-brand-200 bg-brand-50/60 p-3 text-sm" data-testid={`stock-question-${row.rowNumber}`}>
      <p className="text-slate-700">Linked to <strong dir="auto">{target.name}</strong> ({displayModel(target)})</p>
      <p className="mt-1 text-slate-900">
        {counted ? <>Already counted in <bdi>{branchName}</bdi>: <strong>{old}</strong>{warehouse && <>, <strong>{held}</strong> of them in <bdi>{warehouse.name}</bdi></>}. </> : <>Not counted in <bdi>{branchName}</bdi> yet. Old count: <strong>{old}</strong>{old > 0 && ' (in no branch)'}. </>}
        {counted && !!target.unassignedQuantity && <>{target.unassignedQuantity} unassigned units will stay unassigned. </>}
        File: <strong>{inFile}</strong>. {counted ? 'Change it?' : 'Count it now?'}
      </p>
      <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={`Stock of ${target.name}`}>
        {options.map(([key, label, choose]) => (
          <button
            key={key}
            type="button"
            aria-pressed={chosen === key}
            onClick={choose}
            className={`rounded-lg border px-3 py-1.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40 ${chosen === key ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
};

const ConflictRow: React.FC<{
  row: ProductImportPreviewRow;
  quantity: number;
  allRows: ProductImportPreviewRow[];
  branch: { id: string; name: string } | null;
  warehouse: { id: string; name: string } | null;
  error?: string;
  decision?: ProductImportDecision;
  onChange: (decision: ProductImportDecision) => void;
}> = ({ row, quantity, allRows, branch, warehouse, error, decision, onChange }) => {
  const action = decision?.action ?? '';
  const set = (patch: Partial<ProductImportDecision>) =>
    onChange({
      rowNumber: row.rowNumber,
      action: (action || 'CREATE') as ProductImportDecision['action'],
      ...decision,
      ...patch,
    });
  // A skipped row stays linked, so the choice can be taken back.
  const linkedId = decision?.targetProductId ??
    (action === 'EXCLUDE' ? row.suggestedDecision?.targetProductId ?? (row.matches.length === 1 ? row.matches[0].id : undefined) : undefined);
  const target = row.matches.find((match) => match.id === linkedId);
  return (
    <div id={`import-row-${row.rowNumber}`}>
    <RowShell row={row}>
      {error && <p role="alert" dir="auto" className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {target && (action === 'MERGE' || action === 'EXCLUDE') && (
        <StockQuestion inFile={quantity} row={row} target={target} branch={branch} warehouse={warehouse} decision={decision!} onChange={onChange} />
      )}
      {(row.sharedCode || row.conflicts.some(c => c.kind === 'EXTERNAL_CODE')) && (
        <p className="mb-2 text-sm text-amber-900">This code stays with its first owner. A separate product needs a different model and will have no link to this CSV code.</p>
      )}
      <ul className="mb-3 list-disc pl-5 text-xs text-amber-800">
        {row.conflicts.filter((conflict) => conflict.kind !== 'CATEGORY' || takesFileCategory(decision)).map((conflict) => (
          <li key={`${conflict.kind}-${conflict.productId ?? ''}`}>{conflict.message}</li>
        ))}
      </ul>
      {row.matches.length > 0 && (
        <div className="mb-3 grid gap-2 md:grid-cols-2">
          {row.matches.map((match) => (
            <div
              key={match.id}
              className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"
            >
              {match.bucket && (
                <p className={match.bucket === 'SAME' ? 'font-semibold text-emerald-700' : 'font-semibold text-amber-700'}>
                  {bucketLabel[match.bucket]}
                  {match.reasons?.length ? ` — ${match.reasons.join('; ')}` : ''}
                </p>
              )}
              <p className="font-semibold">
                {match.name}
              </p>
              <p>
                {match.brand ?? 'No brand'} · {displayModel(match)}
              </p>
              <p>
                Stock {match.stockQuantity} ·{' '}
                {match.hasOpeningBalance ? 'Onboarded' : 'No opening balance'}
              </p>
            </div>
          ))}
        </div>
      )}
      {!!row.similarRows?.length && (
        <div className="mb-3 grid gap-2 md:grid-cols-2">
          {row.similarRows.map((similar) => (
            <div
              key={similar.rowNumber}
              className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 text-xs"
            >
              <p className="font-semibold text-amber-800">
                {similar.bucket === 'SAME' ? 'Same model in this file' : 'Possibly the same, in this file'}
                {similar.reasons.length ? ` — ${similar.reasons.join('; ')}` : ''}
              </p>
              <p>
                Row {similar.rowNumber}: {similar.externalCode} — {similar.description}
              </p>
              <p>{similar.brand ?? 'No brand'}</p>
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-3">
        <label className="text-xs font-medium text-slate-700">
          Decision
          <select
            className={`${control} mt-1`}
            value={action}
            onChange={(event) =>
              set({
                action: event.target.value as ProductImportDecision['action'],
                targetProductId: undefined,
                inventoryAction: 'OPEN_BRANCH',
              })
            }
          >
            <option value="">Choose…</option>
            <option value="CREATE">Create separately</option>
            {canMergeProductImportRow(row) && <option value="MERGE">Merge into existing</option>}
            {row.conflicts.some((conflict) => ['FILE_CODE', 'FILE_SIMILAR'].includes(conflict.kind)) && (
              <option value="COMBINE">Combine with another CSV row</option>
            )}
            <option value="EXCLUDE">Exclude manually</option>
          </select>
        </label>
        {action === 'MERGE' && (
          <>
            <label className="text-xs font-medium text-slate-700">
              Existing product
              <select
                className={`${control} mt-1`}
                value={decision?.targetProductId ?? ''}
                onChange={(event) => onChange(withFileQuantity(row, { ...decision!, placeUnassignedIn: undefined, targetProductId: event.target.value || undefined, inventoryAction: 'OPEN_BRANCH' }, branch?.id))}
              >
                <option value="">Choose…</option>
                {row.matches.map((match) => (
                  <option key={match.id} value={match.id}>
                    {displayModel(match)} — {match.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="md:col-span-3">
              <p className="mb-1 text-xs font-medium text-slate-700">Fields to take from CSV</p>
              <div className="flex flex-wrap gap-3">
                {(['name', 'model', 'brand', 'category', 'specifications'] as const).map((field) => (
                  <label key={field} className="inline-flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      disabled={row.editedFields?.some(key => key === field)}
                      checked={row.editedFields?.some(key => key === field) || decision?.mergeFields?.includes(field) || false}
                      onChange={(event) =>
                        set({
                          mergeFields: event.target.checked
                            ? [...(decision?.mergeFields ?? []), field]
                            : (decision?.mergeFields ?? []).filter((item) => item !== field),
                        })
                      }
                    />
                    {field} {target && (field === 'brand' || field === 'name' || field === 'model') && row.editedFields?.includes(field) &&
                      <span>{target[field] || 'None'} → {(field === 'name' ? row.description : row[field]) || 'None'}</span>}
                  </label>
                ))}
              </div>
            </div>
          </>
        )}
        {action === 'COMBINE' && (
          <label className="text-xs font-medium text-slate-700">
            Combine into CSV row
            <select
              className={`${control} mt-1`}
              value={decision?.targetRowNumber ?? ''}
              onChange={(event) =>
                set({
                  targetRowNumber: event.target.value ? Number(event.target.value) : undefined,
                })
              }
            >
              <option value="">Choose…</option>
              {allRows
                .filter(
                  (candidate) =>
                    candidate.rowNumber !== row.rowNumber &&
                    (candidate.externalCode.trim().toLowerCase() ===
                      row.externalCode.trim().toLowerCase() ||
                      Boolean(row.similarRows?.some((item) => item.rowNumber === candidate.rowNumber)))
                )
                .map((candidate) => (
                  <option key={candidate.rowNumber} value={candidate.rowNumber}>
                    Row {candidate.rowNumber} — {candidate.description}
                  </option>
                ))}
            </select>
          </label>
        )}
      </div>
    </RowShell>
    </div>
  );
};

export function validProductImportDecision(
  row: ProductImportPreviewRow,
  decision?: ProductImportDecision
) {
  if (!decision) return false;
  if (decision.action === 'EXCLUDE') return true;
  if (decision.action === 'MERGE') return Boolean(decision.targetProductId);
  if (decision.action === 'COMBINE')
    return Boolean(decision.targetRowNumber && decision.targetRowNumber !== row.rowNumber);
  return !row.conflicts.some(c => {
    if (c.kind !== 'EXTERNAL_CODE') return c.kind === 'MODEL' || c.kind === 'NAME_MODEL';
    const owner = row.matches.find(match => match.id === c.productId);
    return !owner || owner.model.trim().toLowerCase() === (row.model ?? row.externalCode).trim().toLowerCase();
  });
}

export const canMergeProductImportRow = (row: ProductImportPreviewRow) => row.matches.length > 0;

function messageOf(error: unknown) {
  const response = (error as { response?: { data?: { error?: { message?: string } } } })?.response;
  return (
    response?.data?.error?.message ??
    (error instanceof Error ? error.message : 'The import could not be completed')
  );
}

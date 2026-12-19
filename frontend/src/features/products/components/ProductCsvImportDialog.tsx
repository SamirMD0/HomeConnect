import React, { useContext, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertTriangle, CheckCircle2, FileUp, GitMerge, ShieldAlert } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { BranchScopeContext } from '../../branches/scope/BranchScopeProvider';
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

/** The preview's own suggestions: merge the same product, combine repeated codes, add look-alikes as new. */
export function suggestedImportDecisions(preview: ProductImportPreview): Record<number, ProductImportDecision> {
  return Object.fromEntries(
    preview.rows.flatMap((row) =>
      row.suggestedDecision ? [[row.rowNumber, { rowNumber: row.rowNumber, ...row.suggestedDecision }]] : []
    )
  );
}

/** An invalid row never blocks the import once it is excluded or its quantity typed. */
export function invalidRowResolved(row: ProductImportPreviewRow, decision?: ProductImportDecision) {
  if (decision?.action === 'EXCLUDE') return true;
  return Boolean(row.quantityFixable && decision?.quantity !== undefined && decision.quantity >= 0);
}

export const ProductCsvImportDialog: React.FC<ProductCsvImportDialogProps> = ({
  open,
  onClose,
}) => {
  const categories = useCategories();
  const branchScope = useContext(BranchScopeContext);
  const brands = useProductBrands();
  const createImport = useCreateProductImport();
  const updateImport = useUpdateProductImport();
  const commitImport = useCommitProductImport();
  const [file, setFile] = useState<File | null>(null);
  const [brand, setBrand] = useState(ALL_BRANDS_VALUE);
  const [sourceSystem, setSourceSystem] = useState('legacy-inventory');
  const [preview, setPreview] = useState<ProductImportPreview | null>(null);
  const [mappings, setMappings] = useState<Record<string, string | null>>({});
  const [classificationFamilies, setClassificationFamilies] = useState<Record<string, string>>({});
  const [classificationDirty, setClassificationDirty] = useState(false);
  const [decisions, setDecisions] = useState<Record<number, ProductImportDecision>>({});
  const [error, setError] = useState('');

  const reset = () => {
    setFile(null);
    setBrand(ALL_BRANDS_VALUE);
    setSourceSystem('legacy-inventory');
    setPreview(null);
    setMappings({});
    setDecisions({});
    setError('');
    setClassificationFamilies({});
    setClassificationDirty(false);
  };
  const close = () => {
    if (!createImport.isPending && !updateImport.isPending && !commitImport.isPending) {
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
      const analyzed = await updateImport.mutateAsync({ id: data.id, categoryMappings: suggested });
      setPreview(analyzed);
      setMappings(suggested);
      setDecisions(suggestedImportDecisions(analyzed));
      setClassificationDirty(false);
    } catch (cause) {
      setError(messageOf(cause));
    }
  };

  const analyze = async () => {
    if (!preview) return;
    const missing = preview.rows.filter((row) => {
      const group = productCategoryGroup(row);
      const key = group.suggestedCategory ? group.key : `row:${row.rowNumber}`;
      return (
        !Object.prototype.hasOwnProperty.call(mappings, key) &&
        !Object.prototype.hasOwnProperty.call(mappings, `row:${row.rowNumber}`)
      );
    });
    if (missing.length) {
      setError(
        `Choose a family and category, or "Uncategorized", for: ${missing
          .slice(0, 5)
          .map((row) => row.externalCode)
          .join(', ')}`
      );
      return;
    }
    setError('');
    try {
      const data = await updateImport.mutateAsync({ id: preview.id, categoryMappings: mappings });
      setPreview(data);
      setDecisions(suggestedImportDecisions(data));
      setClassificationDirty(false);
    } catch (cause) {
      setError(messageOf(cause));
    }
  };

  const conflictRows = preview?.rows.filter((row) => row.status === 'CONFLICT') ?? [];
  const invalidRows = preview?.rows.filter((row) => row.status === 'INVALID') ?? [];
  const hasPendingCategoryMappings =
    classificationDirty ||
    conflictRows.some((row) => row.conflicts.some((conflict) => conflict.kind === 'CATEGORY'));
  const allConflictsResolved =
    !hasPendingCategoryMappings &&
    conflictRows.every((row) => validProductImportDecision(row, decisions[row.rowNumber]));
  const invalidResolved = invalidRows.every((row) =>
    invalidRowResolved(row, decisions[row.rowNumber])
  );
  const canCommit = Boolean(preview && invalidResolved && allConflictsResolved && (!branchScope || branchScope.selectedBranch));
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
        decisions: Object.values(decisions),
      });
      toast.success(
        `Import complete: ${result.summary.created} created, ${result.summary.merged} merged` +
          (result.summary.missingEntries ? `, ${result.summary.missingEntries} Missing – to check entries` : '')
      );
      if (result.summary.placed)
        toast(`${result.summary.placed} products had old stock in no branch. It is now counted in this branch, with the file's quantity.`, { duration: 10_000 });
      close();
    } catch (cause) {
      setError(messageOf(cause));
    }
  };

  /** key is a mapping key: `row:<n>` for one product, or a category group key. */
  const chooseFamily = (key: string, familyId: string) => {
    setClassificationDirty(true);
    setClassificationFamilies((current) => ({ ...current, [key]: familyId }));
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

  const familyOptions = (categories.data ?? []).filter(
    (category) => category.isActive && category.parentId === null && category.childCount > 0
  );
  const categoryLabel = (id: string | null | undefined) => {
    const category = (categories.data ?? []).find((item) => item.id === id);
    if (!category) return 'Mapped category';
    const parent = (categories.data ?? []).find((item) => item.id === category.parentId);
    const family = (categories.data ?? []).find((item) => item.id === parent?.parentId);
    return [family?.name, parent?.name, category.name].filter(Boolean).join(' → ');
  };
  /** The top-level family of a category one or two levels down. */
  const familyOf = (category: Category) => {
    const parent = (categories.data ?? []).find((item) => item.id === category.parentId);
    return parent?.parentId ?? parent?.id;
  };
  const classificationPicker = (key: string) => (
    <div className="grid gap-3 md:grid-cols-2">
      <label className="text-sm">
        Family
        <select
          className={`${control} mt-1`}
          value={classificationFamilies[key] ?? ''}
          onChange={(event) => chooseFamily(key, event.target.value)}
        >
          <option value="">Choose family…</option>
          <option value="__none__">Uncategorized</option>
          {familyOptions.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </select>
      </label>
      {classificationFamilies[key] && classificationFamilies[key] !== '__none__' && (
        <label className="text-sm">
          Category
          <select
            className={`${control} mt-1`}
            value={mappings[key] ?? ''}
            onChange={(event) => chooseCategory(key, event.target.value)}
          >
            <option value="">Choose category…</option>
            {(categories.data ?? [])
              .filter((category) => category.assignable && familyOf(category) === classificationFamilies[key])
              .map((category) => (
                <option key={category.id} value={category.id}>
                  {categoryLabel(category.id).split(' → ').slice(1).join(' → ')}
                </option>
              ))}
          </select>
        </label>
      )}
    </div>
  );

  return (
    <Modal
      isOpen={open}
      onClose={close}
      title="Import products from CSV"
      description="Preview every row and resolve conflicts before anything is written. Existing products are never skipped automatically."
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
              CSV Code becomes an external code and model. Home Connect keeps its generated UUID,
              SKU, and barcode.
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
            <ImportSummary preview={preview} />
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
                  Classify only the unidentified products below.
                </p>
              </div>
              <div className="space-y-5">
                {importFamilySections(preview)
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
              {preview.rows.some((row) => !productCategoryGroup(row).suggestedCategory) && (
                <div className="mt-5 space-y-3">
                  <h4 className="font-semibold text-slate-800">Products needing classification</h4>
                  {preview.rows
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

            {invalidRows.length > 0 && (
              <section className="space-y-2">
                <h3 className="flex items-center gap-2 font-bold text-red-800">
                  <ShieldAlert className="h-4 w-4" />
                  Invalid rows
                </h3>
                <p className="text-xs text-slate-500">
                  These rows do not block the import: exclude them, or type the right quantity.
                </p>
                {invalidRows.map((row) => (
                  <RowShell key={row.rowNumber} row={row}>
                    <ul className="list-disc pl-5 text-sm text-red-700">
                      {row.issues.map((issue) => (
                        <li key={issue}>
                          {issue}
                          {row.fileQuantity !== undefined && ` (the file says ${row.fileQuantity})`}
                        </li>
                      ))}
                    </ul>
                    <InvalidRowDecision
                      row={row}
                      decision={decisions[row.rowNumber]}
                      onChange={(decision) =>
                        setDecisions((current) => ({ ...current, [row.rowNumber]: decision }))
                      }
                    />
                  </RowShell>
                ))}
              </section>
            )}

            {!hasPendingCategoryMappings && conflictRows.length > 0 && (
              <section className="space-y-3">
                <div>
                  <h3 className="flex items-center gap-2 font-bold text-amber-900">
                    <GitMerge className="h-4 w-4" />
                    Conflict review
                  </h3>
                  <p className="text-xs text-slate-500">Each row requires an explicit choice.</p>
                </div>
                {conflictRows.map((row) => (
                  <ConflictRow
                    key={row.rowNumber}
                    row={row}
                    allRows={preview.rows}
                    branch={branchScope?.selectedBranch ?? null}
                    error={errorRow === row.rowNumber ? rowError?.[2] : undefined}
                    decision={decisions[row.rowNumber]}
                    onChange={(decision) =>
                      setDecisions((current) => ({ ...current, [row.rowNumber]: decision }))
                    }
                  />
                ))}
              </section>
            )}

            {preview.counts.ready > 0 && (
              <details className="rounded-xl border border-brand-200 bg-brand-50/40 p-4">
                <summary className="cursor-pointer font-semibold text-brand-800">
                  {preview.counts.ready} products ready to create
                </summary>
                <div className="mt-3 space-y-2">
                  {preview.rows
                    .filter((row) => row.status === 'READY')
                    .map((row) => (
                      <RowShell key={row.rowNumber} row={row} />
                    ))}
                </div>
              </details>
            )}

          </>
        )}
      </div>
    </Modal>
  );
};

const ImportSummary: React.FC<{ preview: ProductImportPreview }> = ({ preview }) => {
  const extra: Array<[string, number, string]> = [];
  if (preview.counts.costMissing) extra.push(['Cost missing', preview.counts.costMissing, 'text-red-700']);
  if (preview.counts.needsReview) extra.push(['Needs review (file)', preview.counts.needsReview, 'text-amber-700']);
  if (preview.counts.missing) extra.push(['Missing – to check (units)', preview.counts.missingUnits ?? preview.counts.missing, 'text-red-700']);
  const buckets = preview.counts.buckets;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-5">
        {([
          ['Rows', preview.counts.total, 'text-slate-800'],
          ['Units', preview.counts.quantity, 'text-slate-800'],
          ['Ready', preview.counts.ready, 'text-emerald-700'],
          ['Conflicts', preview.counts.conflicts, 'text-amber-700'],
          ['Invalid', preview.counts.invalid, 'text-red-700'],
          ...extra,
        ] as Array<[string, number, string]>).map(([label, value, color]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs text-slate-500">{label}</p>
            <p className={`text-2xl font-bold ${color}`}>{value}</p>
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
          Ready
        </span>
      )}
    </div>
    {children && <div className="mt-3">{children}</div>}
  </div>
);

/** Asks, beside the product, what to do with its stock in the selected branch. */
const StockQuestion: React.FC<{
  row: ProductImportPreviewRow;
  target: ProductImportPreviewRow['matches'][number];
  branch: { id: string; name: string } | null;
  decision: ProductImportDecision;
  onChange: (decision: ProductImportDecision) => void;
}> = ({ row, target, branch, decision, onChange }) => {
  const here = target.branchStock?.find((stock) => stock.branchId === branch?.id);
  const counted = Boolean(here?.counted);
  const old = counted ? here!.quantity : target.unassignedQuantity ?? 0;
  const inFile = decision.quantity ?? row.quantity;
  const branchName = branch?.name ?? 'this branch';
  const countAction = counted ? 'RECONCILE' : 'OPEN_BRANCH';
  const chosen = decision.action === 'EXCLUDE' ? 'SKIP'
    : decision.inventoryAction === 'RECONCILE' || (!counted && decision.inventoryAction === 'OPEN_BRANCH') ? 'COUNT' : 'KEEP';
  const merge = (inventoryAction: ProductImportDecision['inventoryAction']) =>
    onChange({ ...decision, action: 'MERGE', targetProductId: target.id, inventoryAction });
  const options: Array<[string, string, () => void]> = [
    ['COUNT', counted ? `Change to ${inFile}` : `Count it: ${inFile}`, () => merge(countAction)],
    ['KEEP', counted ? `Keep ${old}` : old ? `Don't count, leave ${old}` : "Don't count", () => merge('KEEP')],
    ['SKIP', 'Skip this product', () => onChange({ rowNumber: row.rowNumber, action: 'EXCLUDE' })],
  ];
  return (
    <div className="mb-3 rounded-lg border border-brand-200 bg-brand-50/60 p-3 text-sm" data-testid={`stock-question-${row.rowNumber}`}>
      <p className="text-slate-700">Linked to <strong dir="auto">{target.name}</strong> ({target.sku})</p>
      <p className="mt-1 text-slate-900">
        {counted ? <>Already counted in <bdi>{branchName}</bdi>: <strong>{old}</strong>. </> : <>Not counted in <bdi>{branchName}</bdi> yet. Old count: <strong>{old}</strong>{old > 0 && ' (in no branch)'}. </>}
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
  allRows: ProductImportPreviewRow[];
  branch: { id: string; name: string } | null;
  error?: string;
  decision?: ProductImportDecision;
  onChange: (decision: ProductImportDecision) => void;
}> = ({ row, allRows, branch, error, decision, onChange }) => {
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
        <StockQuestion row={row} target={target} branch={branch} decision={decision!} onChange={onChange} />
      )}
      <ul className="mb-3 list-disc pl-5 text-xs text-amber-800">
        {row.conflicts.map((conflict) => (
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
                {match.sku} — {match.name}
              </p>
              <p>
                {match.brand ?? 'No brand'} · {match.model}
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
        {action === 'CREATE' && (
          <>
            <label className="text-xs font-medium text-slate-700">
              Imported code
              <input
                className={`${control} mt-1`}
                value={decision?.externalCode ?? row.externalCode}
                onChange={(event) => set({ externalCode: event.target.value })}
              />
            </label>
            <label className="text-xs font-medium text-slate-700">
              Imported name
              <input
                className={`${control} mt-1`}
                value={decision?.name ?? row.description}
                onChange={(event) => set({ name: event.target.value })}
              />
            </label>
          </>
        )}
        {action === 'MERGE' && (
          <>
            <label className="text-xs font-medium text-slate-700">
              Existing product
              <select
                className={`${control} mt-1`}
                value={decision?.targetProductId ?? ''}
                onChange={(event) => set({ targetProductId: event.target.value || undefined })}
              >
                <option value="">Choose…</option>
                {row.matches.map((match) => (
                  <option key={match.id} value={match.id}>
                    {match.sku} — {match.name}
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
                      checked={decision?.mergeFields?.includes(field) ?? false}
                      onChange={(event) =>
                        set({
                          mergeFields: event.target.checked
                            ? [...(decision?.mergeFields ?? []), field]
                            : (decision?.mergeFields ?? []).filter((item) => item !== field),
                        })
                      }
                    />
                    {field}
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
  const codeChanged = Boolean(
    decision.externalCode?.trim() &&
    decision.externalCode.trim().toLowerCase() !== row.externalCode.trim().toLowerCase()
  );
  if (row.conflicts.some((conflict) => ['EXTERNAL_CODE', 'MODEL'].includes(conflict.kind)))
    return codeChanged;
  if (row.conflicts.some((conflict) => conflict.kind === 'NAME_MODEL')) {
    const nameChanged = Boolean(
      decision.name?.trim() &&
      decision.name.trim().toLowerCase() !== row.description.trim().toLowerCase()
    );
    return codeChanged || nameChanged;
  }
  return true;
}

export const canMergeProductImportRow = (row: ProductImportPreviewRow) => row.matches.length > 0;

function messageOf(error: unknown) {
  const response = (error as { response?: { data?: { error?: { message?: string } } } })?.response;
  return (
    response?.data?.error?.message ??
    (error instanceof Error ? error.message : 'The import could not be completed')
  );
}

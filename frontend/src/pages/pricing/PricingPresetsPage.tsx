import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { Calculator, FileSpreadsheet } from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { downloadCsv, fetchAllRows, toCsv, type ExportColumn } from '../../components/ui/list-export';
import { PageHeader } from '../../components/ui/PageHeader';
import { Pagination } from '../../components/ui/Pagination';
import { SkeletonTable } from '../../components/ui/Skeleton';
import { TablePanel, TableToolbar } from '../../components/ui/TableToolbar';
import { useListQuery } from '../../components/ui/useListQuery';
import { pricingApi } from '../../features/pricing/api/pricing.api';
import { useAuth } from '../../hooks/useAuth';
import { LabelSecretPricingSettings } from '../../features/pricing/components/LabelSecretPricingSettings';
import { PricingPresetActionDialog } from '../../features/pricing/components/PricingPresetActionDialog';
import { PricingPresetFormDialog } from '../../features/pricing/components/PricingPresetFormDialog';
import { PricingPresetsTable } from '../../features/pricing/components/PricingPresetsTable';
import {
  useArchivePricingPreset, useClearLabelSecretPricingPreset, usePricingPresets,
  useRestorePricingPreset, useSetDefaultPricingPreset, useSetLabelSecretPricingPreset,
} from '../../features/pricing/hooks/usePricingPresets';
import { PricingPreset, PricingPresetAction, PricingPresetFilters } from '../../features/pricing/types/pricing.types';
import { pricingLabels } from '../../features/pricing/utils/pricing-labels';

const STATUSES = [
  { value: 'active', label: 'Active / نشطة' },
  { value: 'archived', label: 'Archived / مؤرشفة' },
  { value: 'all', label: 'All / الكل' },
];
const SORTS = [{ value: 'name:asc', label: 'Name A–Z' }, { value: 'updatedAt:desc', label: 'Recently updated' }];
const EXPORT_COLUMNS: ExportColumn<PricingPreset>[] = [
  { header: 'Name', value: (preset) => preset.name },
  { header: 'Product type', value: (preset) => preset.productType },
  { header: 'Expenses %', value: (preset) => preset.expensePercent },
  { header: 'Profit %', value: (preset) => preset.profitPercent },
  { header: 'Buffer %', value: (preset) => preset.discountBufferPercent },
  { header: 'Installment %', value: (preset) => preset.installmentMarkupPercent },
  { header: 'Down payment %', value: (preset) => preset.downPaymentPercent },
  { header: 'Months', value: (preset) => preset.defaultInstallmentMonths },
  { header: 'Mode', value: (preset) => preset.calculationMode },
  { header: 'Rounding', value: (preset) => preset.roundingMode },
  { header: 'Default', value: (preset) => (preset.isDefault ? 'Yes' : 'No') },
  { header: 'Status', value: (preset) => (preset.isActive ? 'Active' : 'Archived') },
];

export const PricingPresetsPage: React.FC = () => {
  const { user } = useAuth();
  const admin = user?.role === 'ADMIN';
  const list = useListQuery({ listKey: 'price-rules', userId: user?.id });
  const { search, sort, direction, page, pageSize } = list.query;
  const status = list.query.filters.status ?? 'active';
  const filters: PricingPresetFilters = {
    search: search || undefined,
    isActive: status === 'all' ? undefined : status === 'active',
    ...(sort ? { sortBy: sort as PricingPresetFilters['sortBy'], sortOrder: direction } : {}),
    page,
    pageSize,
  };
  const [form, setForm] = useState<{open:boolean;preset:PricingPreset|null}>({ open: false, preset: null });
  const [action, setAction] = useState<{preset:PricingPreset;type:PricingPresetAction}|null>(null);
  const query = usePricingPresets(filters);
  const archive = useArchivePricingPreset();
  const restore = useRestorePricingPreset();
  const setDefault = useSetDefaultPricingPreset();
  const setLabelSecret = useSetLabelSecretPricingPreset();
  const clearLabelSecret = useClearLabelSecretPricingPreset();
  list.clampPage(query.isFetching ? undefined : query.data?.pagination.totalPages);

  const exportList = async () => {
    try {
      const rows = await fetchAllRows(async (nextPage, size) => {
        const result = await pricingApi.list({ ...filters, page: nextPage, pageSize: size });
        return { items: result.items, totalPages: result.pagination.totalPages };
      });
      downloadCsv(`price-rules-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(EXPORT_COLUMNS, rows));
    } catch {
      toast.error('Could not export the pricing presets. Try again.');
    }
  };

  const execute = (input: {reason?:string;accountPassword?:string}) => {
    if (!action) return;
    const onSuccess = () => { toast.success('Pricing preset updated / تم تحديث صيغة التسعير'); setAction(null); };
    const onError = () => toast.error('Unable to update pricing preset');
    if (action.type === 'labelSecret') return setLabelSecret.mutate({ id: action.preset.id, input: { accountPassword: input.accountPassword ?? '' } }, { onSuccess, onError });
    if (action.type === 'clearLabelSecret') return clearLabelSecret.mutate({ id: action.preset.id, input: { accountPassword: input.accountPassword ?? '' } }, { onSuccess, onError });
    const protectedInput = { reason: input.reason ?? '' };
    const mutation = { archive, restore, default: setDefault }[action.type];
    mutation.mutate({ id: action.preset.id, input: protectedInput }, { onSuccess, onError });
  };

  const items = query.data?.items ?? [];
  return <div className="space-y-5">
    <PageHeader
      title={pricingLabels.pricingPresets}
      description="Reusable product pricing formulas / صيغ قابلة لإعادة الاستخدام لتسعير المنتجات"
      print
      exports={[{ label: 'Export CSV (Excel)', icon: FileSpreadsheet, onSelect: () => { void exportList(); } }]}
      addNew={admin ? { label: pricingLabels.createPreset, onClick: () => setForm({ open: true, preset: null }) } : undefined}
    />
    <TablePanel
      toolbar={<TableToolbar
        search={{ value: search, onChange: (value) => list.update({ search: value }), label: 'Search name or type', placeholder: 'Search name or type / بحث بالاسم أو النوع', busy: query.isFetching }}
        filter={{ active: status === 'active' ? 0 : 1, content: (
          <label className="block text-sm font-medium text-slate-700">Status / الحالة
            <select value={status} onChange={(event) => list.update({ filters: { status: event.target.value } })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
              {STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
        ) }}
        sort={{ value: `${sort || 'name'}:${sort ? direction : 'asc'}`, options: SORTS, onChange: (value) => {
          const [nextSort, nextDirection] = value.split(':');
          list.update({ sort: nextSort, direction: nextDirection as 'asc' | 'desc' });
        } }}
        onRefresh={() => { void query.refetch(); }}
      />}
      footer={items.length ? <Pagination currentPage={page} totalPages={query.data!.pagination.totalPages} onPageChange={list.setPage} pageSize={pageSize} onPageSizeChange={(size) => list.update({ pageSize: size })} /> : undefined}
    >
      {query.isLoading
        ? <div aria-label="Loading / جارٍ التحميل"><SkeletonTable rows={5} columns={6} /></div>
        : query.isError
          ? <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">Unable to load pricing presets / تعذر تحميل صيغ التسعير</div>
          : items.length
            ? <PricingPresetsTable items={items} admin={admin} onEdit={(preset) => setForm({ open: true, preset })} onAction={(preset, type) => setAction({ preset, type })} />
            : <EmptyState
                icon={<Calculator className="h-8 w-8 text-slate-300" />}
                title={search || status !== 'active' ? 'No matching presets / لا توجد نتائج' : pricingLabels.noPresets}
                description={search || status !== 'active' ? 'Change the search or the status filter.' : 'Presets hold the percentages a product price is calculated from.'}
              />}
    </TablePanel>
    {admin && <LabelSecretPricingSettings />}
    <PricingPresetFormDialog open={form.open} preset={form.preset} onClose={() => setForm({ open: false, preset: null })} />
    <PricingPresetActionDialog preset={action?.preset ?? null} action={action?.type ?? 'archive'} pending={archive.isPending || restore.isPending || setDefault.isPending || setLabelSecret.isPending || clearLabelSecret.isPending} onClose={() => setAction(null)} onConfirm={execute} />
  </div>;
};

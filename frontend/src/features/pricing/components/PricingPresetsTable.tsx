import React from 'react';
import { Archive, Edit3, KeyRound, RotateCcw, Star } from 'lucide-react';
import { Badge } from '../../../components/ui/Badge';
import type { RowMenuItem } from '../../../components/ui/RowMenu';
import { Table, titleColumn, type Column } from '../../../components/ui';
import { PricingPreset, PricingPresetAction } from '../types/pricing.types';

interface Handlers {
  admin: boolean;
  onEdit: (preset: PricingPreset) => void;
  onAction: (preset: PricingPreset, action: PricingPresetAction) => void;
}

/** A preset that sets the hidden label price cannot be archived; the default cannot be set twice. */
export function presetRowActions(preset: PricingPreset, { admin, onEdit, onAction }: Handlers): RowMenuItem[] {
  const items: RowMenuItem[] = [{ label: 'Edit', icon: Edit3, onSelect: () => onEdit(preset) }];
  if (!admin) return items;
  if (!preset.isActive) return [...items, { label: 'Restore', icon: RotateCcw, onSelect: () => onAction(preset, 'restore') }];
  if (!preset.isDefault) items.push({ label: 'Set default', icon: Star, onSelect: () => onAction(preset, 'default') });
  items.push(preset.isLabelSecretAllowed
    ? { label: 'Remove from staff label pricing', icon: KeyRound, onSelect: () => onAction(preset, 'clearLabelSecret') }
    : { label: 'Allow for staff label pricing', icon: KeyRound, onSelect: () => onAction(preset, 'labelSecret') });
  if (!preset.isLabelSecretAllowed) items.push({ label: 'Archive', icon: Archive, tone: 'danger', onSelect: () => onAction(preset, 'archive') });
  return items;
}

const percent = (value: string) => <bdi dir="ltr" className="tabular-nums">{value}%</bdi>;

const columns: Column<PricingPreset>[] = [
  titleColumn({
    header: 'Name',
    wrap: 'min-w-40',
    text: (preset) => preset.name,
    name: (preset) => (
      <div className="flex flex-wrap items-center gap-2">
        <span dir="auto" className="user-text font-semibold text-slate-900">{preset.name}</span>
        {preset.isDefault && <Badge tone="warning">Default</Badge>}
        {preset.isLabelSecretAllowed && <Badge tone="info">Allowed for staff labels / مسموح لرمز الموظف</Badge>}
      </div>
    ),
  }),
  { header: 'Product Type', accessor: (preset) => <span dir="auto" className="user-text">{preset.productType ?? '—'}</span> },
  { header: 'Expenses', accessor: (preset) => percent(preset.expensePercent) },
  { header: 'Profit', accessor: (preset) => percent(preset.profitPercent) },
  { header: 'Buffer', accessor: (preset) => percent(preset.discountBufferPercent) },
  { header: 'Installment', accessor: (preset) => percent(preset.installmentMarkupPercent) },
  { header: 'Down Payment', accessor: (preset) => percent(preset.downPaymentPercent) },
  { header: 'Months', accessor: 'defaultInstallmentMonths' },
  { header: 'Mode', accessor: 'calculationMode' },
  { header: 'Status', accessor: (preset) => <Badge tone={preset.isActive ? 'brand' : 'neutral'}>{preset.isActive ? 'Active' : 'Archived'}</Badge> },
];

export const PricingPresetsTable: React.FC<Handlers & { items: PricingPreset[] }> = ({ items, ...handlers }) => (
  <Table
    framed={false}
    data={items}
    columns={columns}
    keyExtractor={(preset) => preset.id}
    rowActions={(preset) => presetRowActions(preset, handlers)}
    rowActionsLabel={(preset) => `Actions for ${preset.name}`}
  />
);

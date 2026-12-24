import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import { Button, FormField, Select, TableToolbar } from '../../../components/ui';
import type { SalesOrderFilters as FilterValues } from '../types/sales-orders.types';
import { FULFILLMENT_STATUS_LABELS, PAYMENT_STATUS_LABELS, SALES_CHANNEL_LABELS } from '../utils/sales-order-labels';

/** How long typing has to pause before the list is asked again. */
const SEARCH_PAUSE_MS = 300;

/** The toolbar above the order register: search, the three filters and refresh. */
export function SalesOrderFilters({ filters, onChange, onReset, onRefresh, busy }: {
  filters: FilterValues;
  onChange: (key: keyof FilterValues, value: string) => void;
  onReset: () => void;
  onRefresh?: () => void;
  busy?: boolean;
}): ReactNode {
  const applied = filters.search ?? '';
  const [text, setText] = useState(applied);
  // What this box last sent, so the address catching up does not undo newer typing.
  const sent = useRef(applied);
  const change = useRef(onChange);
  useEffect(() => { change.current = onChange; });

  useEffect(() => {
    if (applied === sent.current) return;
    sent.current = applied;
    setText(applied);
  }, [applied]);

  useEffect(() => {
    if (text === sent.current) return undefined;
    const timer = setTimeout(() => { sent.current = text; change.current('search', text); }, SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const reset = () => { sent.current = ''; setText(''); onReset(); };
  const active = [filters.salesChannel?.[0], filters.paymentStatus?.[0], filters.fulfillmentStatus?.[0]].filter(Boolean).length;

  return <TableToolbar
    search={{ value: text, onChange: setText, placeholder: 'Search / البحث', busy }}
    onRefresh={onRefresh}
    actions={(active > 0 || text) && <Button variant="secondary" icon={<RotateCcw />} onClick={reset}>Reset / إعادة</Button>}
    filter={{ active, content: <div className="space-y-3">
      <FormField label="Channel / القناة">{(field) => <Select {...field} value={filters.salesChannel?.[0] ?? ''} onChange={(e) => onChange('salesChannel', e.target.value)}><option value="">All channels</option>{Object.entries(SALES_CHANNEL_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select>}</FormField>
      <FormField label="Payment / الدفع">{(field) => <Select {...field} value={filters.paymentStatus?.[0] ?? ''} onChange={(e) => onChange('paymentStatus', e.target.value)}><option value="">All payments</option>{Object.entries(PAYMENT_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select>}</FormField>
      <FormField label="Fulfillment / التجهيز">{(field) => <Select {...field} value={filters.fulfillmentStatus?.[0] ?? ''} onChange={(e) => onChange('fulfillmentStatus', e.target.value)}><option value="">All statuses</option>{Object.entries(FULFILLMENT_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select>}</FormField>
    </div> }}
  />;
}

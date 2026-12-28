import { Link, Navigate, useLocation } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Badge, buttonClasses, Card, Pagination, Table, TablePanel } from '../../components/ui';
import type { Column } from '../../components/ui';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { useTreasuryContext, useTreasuryQuery } from './hooks';
import { ExtrasFrame } from './ExtrasUI';
import { DateInput, ReadProblem, useListAddress } from './extras-page';
import { Money, State } from './TreasuryUI';
import { treasuryDate } from './treasury-format';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import type { CurrencyExchangeRecord, Paged } from './extras-types';

export function ExchangeStatus({ row }: { row: CurrencyExchangeRecord }) {
  return row.reversedAt ? (
    <Badge tone="neutral">Reversed / معكوس</Badge>
  ) : (
    <Badge tone="success">Posted / مرحّل</Badge>
  );
}
/** A gain is money in; a loss is ordinary business, so it is named but not red. */
export function GainLoss({ value }: { value: string }) {
  const loss = value.startsWith('-'),
    none = Number(value) === 0;
  return (
    <span className="whitespace-nowrap">
      <Money value={value} currency="USD" className={loss || none ? '' : 'text-green-700'} />
      {!none && <span className="block text-xs text-slate-500">{loss ? 'Loss / خسارة' : 'Gain / ربح'}</span>}
    </span>
  );
}

export function CurrencyExchangesPage() {
  const context = useTreasuryContext();
  const location = useLocation();
  const old = new URLSearchParams(location.search).get('exchange');
  if (old) return <Navigate to={`/treasury/exchanges/${old}`} replace />;
  return (
    <ExtrasFrame
      title="Currency exchange / صرف العملات"
      intro="Move between two currencies at one branch, using the actual amounts exchanged. / حوّل بين عملتين داخل الفرع مع حفظ المبالغ الفعلية وسعر الصرف."
      actions={
        context.canWrite ? (
          <Link to="/treasury/exchanges/new" state={{ from: location.search }} className={buttonClasses('primary', 'lg')}>
            <Plus className="size-4" aria-hidden="true" />
            Record exchange / تسجيل صرف
          </Link>
        ) : undefined
      }
    >
      <ExchangesContent />
    </ExtrasFrame>
  );
}

function ExchangesContent() {
  const context = useTreasuryContext();
  const location = useLocation();
  const today = todayAsBusinessDate();
  const { params, page, pageSize, set } = useListAddress();
  const from = params.get('from') || `${today.slice(0, 7)}-01`;
  const to = params.get('to') || today;
  const rows = useTreasuryQuery<Paged<CurrencyExchangeRecord>>('currency-exchanges', { from, to, page, pageSize });
  const back = { from: location.search };
  const open = (row: CurrencyExchangeRecord) => `/treasury/exchanges/${row.id}`;
  const side = (name: string, amount: string, currency: CurrencyExchangeRecord['fromCurrency']) => (
    <span className="block">
      <Money value={amount} currency={currency} />
      <span className="user-text block text-xs text-slate-500" dir="auto">{name}</span>
    </span>
  );
  const columns: Column<CurrencyExchangeRecord>[] = [
    {
      header: 'Date / التاريخ',
      // Status sits under the date so the row menu stays on screen at 1024 px.
      accessor: (row) => (
        <span className="block space-y-1">
          <Link to={open(row)} state={back} className="whitespace-nowrap font-semibold text-brand-700 hover:underline">
            <bdi>{treasuryDate(row.businessDate)}</bdi>
          </Link>
          <span className="block"><ExchangeStatus row={row} /></span>
        </span>
      ),
    },
    { header: 'Paid out / المصروف', accessor: (row) => side(row.fromBox.name, row.fromAmount, row.fromCurrency) },
    { header: 'Received / المقبوض', accessor: (row) => side(row.toBox.name, row.toAmount, row.toCurrency) },
    { header: 'Gain/loss / الربح', align: 'end', accessor: (row) => <GainLoss value={row.gainUsd} /> },
  ];
  return (
    <>
      <Card dense>
        <div className="grid gap-3 sm:grid-cols-2">
          <DateInput label="From / من" value={from} max={to} onChange={(value) => set({ from: value })} />
          <DateInput label="To / إلى" value={to} min={from} onChange={(value) => set({ to: value })} />
        </div>
      </Card>
      {rows.error && rows.data && <RefreshFailed onRetry={() => void rows.refetch()} />}
      {!rows.data ? (
        rows.error ? (
          <ReadProblem error={rows.error} retry={() => void rows.refetch()} back={{ to: '/treasury', label: 'Funds box / الصندوق' }} />
        ) : (
          <State kind="loading" />
        )
      ) : (
        <TablePanel
          footer={
            <Pagination
              currentPage={page}
              totalPages={Math.max(1, Math.ceil(rows.data.total / pageSize))}
              onPageChange={(next) => set({ page: String(next) })}
              pageSize={pageSize}
              onPageSizeChange={(size) => set({ pageSize: String(size) })}
            />
          }
        >
          <Table
            framed={false}
            data={rows.data.rows}
            columns={columns}
            keyExtractor={(row) => row.id}
            rowActions={(row) => [
              { label: 'Open / فتح', to: open(row), state: back },
              ...(context.canWrite && !row.reversedAt
                ? [{ label: 'Reverse both / عكس السندين', tone: 'danger' as const, to: `${open(row)}?action=reverse`, state: back }]
                : []),
            ]}
            emptyState={
              <p role="status" className="p-8 text-center text-sm text-slate-600">
                {params.get('from') || params.get('to') || page > 1
                  ? 'No exchange in these dates. / لا عمليات في هذه الفترة.'
                  : 'No exchange this month yet. Use “Record exchange”. / لا عمليات صرف هذا الشهر.'}
              </p>
            }
          />
        </TablePanel>
      )}
    </>
  );
}

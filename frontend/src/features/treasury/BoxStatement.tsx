import { useEffect } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { DetailHeader } from '../../components/ui/Detail';
import { EmptyState } from '../../components/ui/EmptyState';
import { Pagination } from '../../components/ui/Pagination';
import { Table } from '../../components/ui/Table';
import { TablePanel, TableToolbar } from '../../components/ui/TableToolbar';
import { titleColumn } from '../../components/ui/title-column';
import { isRecordGone } from '../../lib/record-gone';
import { Loaded } from './Loaded';
import { Money, VoucherLink } from './TreasuryUI';
import { kindLabels, treasuryDate, typeLabels } from './treasury-format';
import { useTreasuryQuery } from './hooks';
import type { CashBox, Statement } from './types';

type Entry = Statement['entries'][number];

/** One box's movements between two dates, with the running balance. */
export function BoxStatement({
  boxId,
  box,
  backTo,
  from,
  to,
  page,
  pageSize,
  onDates,
  onPage,
  onPageSize,
  onRefresh,
  clampPage,
  linkState,
}: {
  boxId: string;
  /** The box as the box list knows it, when it does. */
  box?: CashBox;
  backTo: string;
  from: string;
  to: string;
  page: number;
  pageSize: number;
  onDates: (from: string, to: string) => void;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  onRefresh: () => void;
  clampPage: (totalPages: number | undefined) => void;
  linkState?: unknown;
}) {
  const statement = useTreasuryQuery<Statement>(
    `boxes/${boxId}/statement`,
    { from, to, page, pageSize },
    from <= to
  );
  const data = statement.data;
  const totalPages = data ? Math.ceil(data.total / pageSize) : undefined;
  // A saved page past the end moves back once the count is known.
  useEffect(() => {
    clampPage(totalPages);
  }, [clampPage, totalPages, page]);
  // Removed, or not in this branch: nothing already read of it stays on screen.
  const gone = statement.isError && isRecordGone(statement.error);
  const shown = gone ? undefined : (data?.box ?? box);
  return (
    <div className="min-w-0 space-y-4">
      <DetailHeader
        backTo={backTo}
        backLabel="Back / رجوع"
        title={<bdi dir="auto">{shown?.name ?? 'Box statement / كشف الصندوق'}</bdi>}
        subtitle={
          shown && (
            <>
              {kindLabels[shown.kind]} · <bdi dir="auto">{shown.branch?.name}</bdi> ·{' '}
              {shown.currency}
              {' · '}Balance now / الرصيد الحالي:{' '}
              <Money value={shown.balance} currency={shown.currency} />
            </>
          )
        }
        actions={
          <Button variant="secondary" icon={<RefreshCw />} onClick={onRefresh}>
            Refresh / تحديث
          </Button>
        }
      />
      <TablePanel
        toolbar={!gone && <TableToolbar dateRange={{ from, to, onChange: onDates }} />}
        footer={
          !gone && data && data.total > 0 ? (
            <>
              <p className="px-1 text-xs text-slate-500">{data.total} entries / حركة</p>
              <Pagination
                currentPage={page}
                totalPages={Math.max(1, Math.ceil(data.total / pageSize))}
                onPageChange={onPage}
                pageSize={pageSize}
                onPageSizeChange={onPageSize}
              />
            </>
          ) : undefined
        }
      >
        {gone ? (
          <EmptyState
            title="This box is not available here / هذا الصندوق غير متاح هنا"
            description="It was removed, or it belongs to another branch. Go back to the funds box. / أُزيل الصندوق أو يتبع فرعاً آخر. ارجع إلى الصندوق."
          />
        ) : from > to ? (
          <p role="alert" className="text-sm text-red-700">
            Start date must come first / تاريخ البداية يجب أن يسبق النهاية
          </p>
        ) : (
          <Loaded query={statement}>
            {(statementData) => {
              const currency = statementData.box.currency;
              return (
                <>
                  <dl className="flex flex-wrap gap-3">
                    {[
                      ['Opening / الافتتاح', statementData.openingBalance],
                      ...(page > 1
                        ? [['Brought to this page / المنقول', statementData.pageOpeningBalance]]
                        : []),
                      ['Closing / الختام', statementData.closingBalance],
                    ].map(([label, value]) => (
                      <div key={label} className="rounded-lg bg-slate-50 px-4 py-2">
                        <dt className="text-xs text-slate-500">{label}</dt>
                        <dd className="text-lg">
                          <Money value={value} currency={currency} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <Table
                    framed={false}
                    data={statementData.entries}
                    keyExtractor={(row) => row.id}
                    emptyState={
                      <EmptyState
                        title="No movements in these dates / لا حركات في هذه التواريخ"
                        description="Change the From and To dates to see others. / غيّر تاريخي البداية والنهاية."
                      />
                    }
                    detail={(row) =>
                      row.voucher.reason && (
                        <p className="user-text text-xs text-slate-600">
                          Reason / السبب: <bdi dir="auto">{row.voucher.reason}</bdi>
                        </p>
                      )
                    }
                    columns={[
                      {
                        header: 'Date / التاريخ',
                        accessor: (row) => <bdi>{treasuryDate(row.businessDate)}</bdi>,
                      },
                      {
                        header: 'Voucher / السند',
                        accessor: (row) =>
                          row.voucher.canView === false ? (
                            <span className="text-slate-500">{row.voucher.number}</span>
                          ) : (
                            <VoucherLink id={row.voucher.id} state={linkState}>
                              {row.voucher.number}
                            </VoucherLink>
                          ),
                      },
                      { header: 'Type / النوع', accessor: (row) => typeLabels[row.voucher.type] },
                      {
                        header: 'Movement / الحركة',
                        align: 'end',
                        accessor: (row) => (
                          <Money
                            value={row.amount}
                            currency={currency}
                            className={row.amount.startsWith('-') ? '' : 'text-emerald-800'}
                          />
                        ),
                      },
                      {
                        header: 'Running balance / الرصيد الجاري',
                        align: 'end',
                        accessor: (row) => <Money value={row.runningBalance} currency={currency} />,
                      },
                      titleColumn<Entry>({
                        header: 'Recorded by / المسجّل',
                        text: (row) => row.voucher.createdBy.fullName,
                        name: (row) => <bdi dir="auto">{row.voucher.createdBy.fullName}</bdi>,
                      }),
                    ]}
                  />
                </>
              );
            }}
          </Loaded>
        )}
      </TablePanel>
    </div>
  );
}

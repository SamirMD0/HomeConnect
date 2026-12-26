import { EmptyState } from '../../components/ui/EmptyState';
import { Table } from '../../components/ui/Table';
import { titleColumn } from '../../components/ui/title-column';
import { useTreasuryContext, useTreasuryQuery } from './hooks';
import { Loaded } from './Loaded';
import { Money, Panel, State, VoucherLink } from './TreasuryUI';
import { treasuryDate, typeLabels } from './treasury-format';
import type { Movements, Reconciliation } from './types';
export function TreasuryMovements({ from, to }: { from: string; to: string }) {
  const query = useTreasuryQuery<Movements>('reports/movements', { from, to }, from <= to);
  if (from > to) return null;
  const name = (row: Movements['groups'][number]) =>
    `${typeLabels[row.type] ?? row.type} · ${row.currency}`;
  return (
    <Panel title="Treasury movements / حركات الصندوق">
      <p className="mb-4 text-sm text-slate-600">
        USD uses each voucher’s saved exchange rate. Internal transfers net to zero. / الدولار بسعر
        الصرف المحفوظ لكل سند. صافي التحويلات الداخلية صفر.
      </p>
      <Loaded query={query}>
        {(data) => (
          <Table
            framed={false}
            data={data.groups}
            keyExtractor={(row) => `${row.type}-${row.currency}`}
            emptyState={
              <EmptyState
                title="No movements in these dates / لا حركات في هذه التواريخ"
                description="Change the From and To dates. / غيّر تاريخي البداية والنهاية."
              />
            }
            columns={[
              titleColumn<Movements['groups'][number]>({
                header: 'Type / النوع',
                text: name,
                name: (row) => <span className="font-semibold text-slate-900">{name(row)}</span>,
              }),
              {
                header: 'In / داخل',
                align: 'end',
                accessor: (row) => (
                  <Money value={row.moneyIn} currency={row.currency} className="text-emerald-800" />
                ),
              },
              {
                header: 'Out / خارج',
                align: 'end',
                accessor: (row) => <Money value={row.moneyOut} currency={row.currency} />,
              },
              {
                header: 'Net / الصافي',
                align: 'end',
                accessor: (row) => <Money value={row.net} currency={row.currency} />,
              },
              {
                header: 'Saved-rate USD net / الصافي بالدولار المحفوظ',
                align: 'end',
                accessor: (row) => <Money value={row.snapshotNetUsd} currency="USD" />,
              },
              { header: 'Vouchers / السندات', align: 'end', accessor: (row) => row.voucherCount },
            ]}
          />
        )}
      </Loaded>
    </Panel>
  );
}
const sourceName = (row: Reconciliation['rows'][number]) =>
  ({
    CUSTOMER_PAYMENT: 'Customer payment / دفعة زبون',
    CUSTOMER_REFUND: 'Customer refund / رد نقدي',
    SUPPLIER_PAYMENT: 'Supplier payment / دفعة مورّد',
    RETURN_REVERSAL: 'Recovered refund / استرداد مبلغ مرتجع',
  })[row.sourceType as string] ?? row.sourceType;

export function TreasuryReconciliationView({
  from,
  to,
  linkState,
}: {
  from: string;
  to: string;
  linkState?: unknown;
}) {
  const { admin } = useTreasuryContext();
  const query = useTreasuryQuery<Reconciliation>(
    'reports/reconciliation',
    { from, to },
    admin && from <= to
  );
  if (!admin) return <State kind="no-access" />;
  if (from > to) return null;
  return (
    <Panel title="Treasury reconciliation / مطابقة الصندوق">
      <p className="mb-4 text-sm text-slate-600">
        Saved source and voucher rates. Historical and imported sources stay excluded. Closed-date
        corrections can post on a later date. / أسعار الصرف المحفوظة للمصادر والسندات. السجلات
        التاريخية والمستوردة مستثناة. قد تُرحّل تصحيحات التواريخ المقفلة في تاريخ لاحق.
      </p>
      <Loaded query={query}>
        {(data) => (
          <>
            <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {(
                [
                  ['Document net / صافي المستندات', data.documentNetUsd],
                  ['Tracked document net / صافي المستندات المتتبعة', data.trackedDocumentNetUsd],
                  [
                    'Excluded historical net / الصافي التاريخي المستثنى',
                    data.excludedDocumentNetUsd,
                  ],
                  [
                    'Treasury source-period net / صافي سندات المصادر بالفترة',
                    data.treasurySourcePeriodNetUsd,
                  ],
                  ['Posting-date difference / فرق تاريخ الترحيل', data.timingDifferenceUsd],
                  ['Other receipts and payouts / قبض وصرف آخر', data.otherReceiptsAndPaymentsUsd],
                  ['Opening (separate) / الافتتاح منفصل', data.openingNetUsd],
                  ['Adjustments (separate) / التسويات منفصلة', data.adjustmentNetUsd],
                  [
                    'External treasury net / صافي حركة الصندوق الخارجية',
                    data.treasuryExternalPeriodNetUsd,
                  ],
                ] as const
              ).map(([label, amount]) => (
                <div key={label} className="rounded-lg bg-slate-50 p-3">
                  <p className="mb-2 text-sm text-slate-600">{label}</p>
                  <Money value={amount} currency="USD" />
                </div>
              ))}
            </div>
            <p
              className={`mb-4 rounded-lg p-3 text-sm ${data.unmatchedCount ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-900'}`}
              role="status"
            >
              Tracked / متتبع: {data.trackedSourceCount} · Excluded / مستثنى:{' '}
              {data.excludedSourceCount} · Unmatched / غير مطابق: {data.unmatchedCount}
            </p>
            <div className="max-h-[36rem] overflow-auto">
              <Table
                framed={false}
                data={data.rows}
                keyExtractor={(row) => `${row.sourceType}-${row.sourceId}`}
                emptyState={
                  <EmptyState
                    title="Nothing to match in these dates / لا شيء للمطابقة"
                    description="Change the From and To dates. / غيّر تاريخي البداية والنهاية."
                  />
                }
                columns={[
                  titleColumn<Reconciliation['rows'][number]>({
                    header: 'Source / المصدر',
                    text: sourceName,
                    name: (row) => (
                      <span className="font-semibold text-slate-900">{sourceName(row)}</span>
                    ),
                    note: (row) =>
                      !row.inDocumentPeriod && (
                        <p className="text-xs text-slate-500">
                          Source outside period / المصدر خارج الفترة
                        </p>
                      ),
                  }),
                  {
                    header: 'Date / التاريخ',
                    accessor: (row) => <bdi>{treasuryDate(row.businessDate)}</bdi>,
                  },
                  {
                    header: 'Amount / المبلغ',
                    align: 'end',
                    accessor: (row) => <Money value={row.amount} currency={row.currency} />,
                  },
                  {
                    header: 'Result / النتيجة',
                    accessor: (row) =>
                      row.excludedReason ? (
                        <span className="text-amber-900">
                          Excluded / مستثنى: {row.excludedReason}
                        </span>
                      ) : row.matched ? (
                        <span className="text-emerald-800">Matched / مطابق</span>
                      ) : (
                        <span className="font-semibold text-red-700">Review / مراجعة</span>
                      ),
                  },
                  {
                    header: 'Voucher dates / تواريخ السندات',
                    accessor: (row) =>
                      row.postingDates.map((d) => (
                        <div key={d}>
                          <bdi>{treasuryDate(d)}</bdi>
                        </div>
                      )),
                  },
                  {
                    header: 'Vouchers / السندات',
                    accessor: (row) =>
                      row.voucherIds.map((id, index) => (
                        <div key={id}>
                          <VoucherLink id={id} state={linkState}>
                            Voucher / سند {index + 1}
                          </VoucherLink>
                        </div>
                      )),
                  },
                ]}
              />
            </div>
            {data.missingSourceReferences.length > 0 && (
              <div className="mt-4 rounded-lg bg-red-50 p-3 text-red-800">
                <p>Missing source references / مراجع مصادر مفقودة</p>
                {data.missingSourceReferences.map((v) => (
                  <div key={v.voucherId}>
                    <VoucherLink id={v.voucherId} state={linkState}>
                      {v.number}
                    </VoucherLink>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </Loaded>
    </Panel>
  );
}

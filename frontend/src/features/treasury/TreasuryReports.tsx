import { useTreasuryContext, useTreasuryQuery } from './hooks';
import { Money, Panel, State, tableClass, VoucherLink } from './TreasuryUI';
import { treasuryDate, typeLabels } from './treasury-format';
import type { Movements, Reconciliation } from './types';
export function TreasuryMovements({ from, to }: { from: string; to: string }) {
  const query = useTreasuryQuery<Movements>('reports/movements', { from, to });
  return (
    <Panel title="Treasury movements / حركات الصندوق">
      <p className="mb-4 text-sm text-slate-600">
        USD uses each voucher’s saved exchange rate. Internal transfers net to zero. / الدولار بسعر
        الصرف المحفوظ لكل سند. صافي التحويلات الداخلية صفر.
      </p>
      {query.isPending ? (
        <State kind="loading" />
      ) : query.isError ? (
        <State kind="error" retry={() => void query.refetch()} />
      ) : !query.data?.groups.length ? (
        <State kind="empty" />
      ) : (
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                {[
                  'Type / النوع',
                  'In / داخل',
                  'Out / خارج',
                  'Net / الصافي',
                  'Saved-rate USD net / الصافي بالدولار المحفوظ',
                  'Vouchers / السندات',
                ].map((label) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {query.data.groups.map((row) => (
                <tr key={`${row.type}-${row.currency}`}>
                  <td>
                    {typeLabels[row.type] ?? row.type} · {row.currency}
                  </td>
                  <td>
                    <Money
                      value={row.moneyIn}
                      currency={row.currency}
                      className="text-emerald-800"
                    />
                  </td>
                  <td>
                    <Money value={row.moneyOut} currency={row.currency} />
                  </td>
                  <td>
                    <Money value={row.net} currency={row.currency} />
                  </td>
                  <td>
                    <Money value={row.snapshotNetUsd} currency="USD" />
                  </td>
                  <td>{row.voucherCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
export function TreasuryReconciliationView({ from, to }: { from: string; to: string }) {
  const { admin } = useTreasuryContext();
  const query = useTreasuryQuery<Reconciliation>('reports/reconciliation', { from, to }, admin);
  if (!admin) return <State kind="no-access" />;
  return (
    <Panel title="Treasury reconciliation / مطابقة الصندوق">
      <p className="mb-4 text-sm text-slate-600">
        Saved source and voucher rates. Historical and imported sources stay excluded. Closed-date
        corrections can post on a later date. / أسعار الصرف المحفوظة للمصادر والسندات. السجلات
        التاريخية والمستوردة مستثناة. قد تُرحّل تصحيحات التواريخ المقفلة في تاريخ لاحق.
      </p>
      {query.isPending ? (
        <State kind="loading" />
      ) : query.isError ? (
        <State kind="error" retry={() => void query.refetch()} />
      ) : (
        query.data && (
          <>
            <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {(
                [
                  ['Document net / صافي المستندات', query.data.documentNetUsd],
                  [
                    'Tracked document net / صافي المستندات المتتبعة',
                    query.data.trackedDocumentNetUsd,
                  ],
                  [
                    'Excluded historical net / الصافي التاريخي المستثنى',
                    query.data.excludedDocumentNetUsd,
                  ],
                  [
                    'Treasury source-period net / صافي سندات المصادر بالفترة',
                    query.data.treasurySourcePeriodNetUsd,
                  ],
                  ['Posting-date difference / فرق تاريخ الترحيل', query.data.timingDifferenceUsd],
                  [
                    'Other receipts and payouts / قبض وصرف آخر',
                    query.data.otherReceiptsAndPaymentsUsd,
                  ],
                  ['Opening (separate) / الافتتاح منفصل', query.data.openingNetUsd],
                  ['Adjustments (separate) / التسويات منفصلة', query.data.adjustmentNetUsd],
                  [
                    'External treasury net / صافي حركة الصندوق الخارجية',
                    query.data.treasuryExternalPeriodNetUsd,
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
              className={`mb-4 rounded-lg p-3 text-sm ${query.data.unmatchedCount ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-900'}`}
              role="status"
            >
              Tracked / متتبع: {query.data.trackedSourceCount} · Excluded / مستثنى:{' '}
              {query.data.excludedSourceCount} · Unmatched / غير مطابق: {query.data.unmatchedCount}
            </p>
            {!query.data.rows.length ? (
              <State kind="empty" />
            ) : (
              <div className="max-h-[36rem] overflow-auto">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      {[
                        'Source / المصدر',
                        'Date / التاريخ',
                        'Amount / المبلغ',
                        'Result / النتيجة',
                        'Voucher dates / تواريخ السندات',
                        'Vouchers / السندات',
                      ].map((label) => (
                        <th key={label}>{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {query.data.rows.map((row) => (
                      <tr key={`${row.sourceType}-${row.sourceId}`}>
                        <td>
                          {(
                            {
                              CUSTOMER_PAYMENT: 'Customer payment / دفعة زبون',
                              CUSTOMER_REFUND: 'Customer refund / رد نقدي',
                              SUPPLIER_PAYMENT: 'Supplier payment / دفعة مورّد',
                              RETURN_REVERSAL: 'Recovered refund / استرداد مبلغ مرتجع',
                            } as Record<string, string>
                          )[row.sourceType] ?? row.sourceType}
                          {!row.inDocumentPeriod && (
                            <p className="text-xs text-slate-500">
                              Source outside period / المصدر خارج الفترة
                            </p>
                          )}
                        </td>
                        <td>
                          <bdi>{treasuryDate(row.businessDate)}</bdi>
                        </td>
                        <td>
                          <Money value={row.amount} currency={row.currency} />
                        </td>
                        <td>
                          {row.excludedReason ? (
                            <span className="text-amber-900">
                              Excluded / مستثنى: {row.excludedReason}
                            </span>
                          ) : row.matched ? (
                            <span className="text-emerald-800">Matched / مطابق</span>
                          ) : (
                            <span className="font-semibold text-red-700">Review / مراجعة</span>
                          )}
                        </td>
                        <td>
                          {row.postingDates.map((d) => (
                            <div key={d}>
                              <bdi>{treasuryDate(d)}</bdi>
                            </div>
                          ))}
                        </td>
                        <td>
                          {row.voucherIds.map((id, index) => (
                            <div key={id}>
                              <VoucherLink id={id}>Voucher / سند {index + 1}</VoucherLink>
                            </div>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {query.data.missingSourceReferences.length > 0 && (
              <div className="mt-4 rounded-lg bg-red-50 p-3 text-red-800">
                <p>Missing source references / مراجع مصادر مفقودة</p>
                {query.data.missingSourceReferences.map((v) => (
                  <div key={v.voucherId}>
                    <VoucherLink id={v.voucherId}>{v.number}</VoucherLink>
                  </div>
                ))}
              </div>
            )}
          </>
        )
      )}
    </Panel>
  );
}

import { useEffect } from 'react';
import { HandCoins } from 'lucide-react';
import { Button } from '../../../components/ui';
import { formatMoney } from '../../customer-financial/utils/financial-format';
import { useDeposits } from '../../deposits/useDeposits';
import { currentDeposits, MAX_SALE_DEPOSITS, type SaleDeposit } from './new-sale-model';

/**
 * The customer's deposits that can pay this sale. One is used only when asked.
 * They are a help, not a condition: the sale goes on when they cannot be loaded.
 */
export function SaleDeposits({ customerId, branchId, used, onChange }: {
  customerId: string;
  branchId: string | null;
  used: SaleDeposit[];
  onChange: (deposits: SaleDeposit[]) => void;
}) {
  const { data, isError, refetch } = useDeposits({ status: 'HELD', customerId, page: 1, pageSize: 100 }, Boolean(branchId));
  // The list keeps the last customer's rows while the next one's load.
  const rows = (data?.items ?? []).filter((row) => row.customer.id === customerId && row.branchId === branchId
    && row.kind === 'DEPOSIT' && row.can.useOnInvoice && Number(row.free) > 0);
  // A chosen deposit that left the list must still be removable.
  const gone = data ? used.filter((deposit) => !rows.some((row) => row.id === deposit.advanceId)) : [];
  // What a chosen deposit pays changes when some of it is used elsewhere.
  const current = currentDeposits({ deposits: used }, rows).deposits;
  useEffect(() => {
    if (current !== used) onChange(current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current.map((deposit) => `${deposit.advanceId}:${deposit.free}`).join()]);
  if (!rows.length && !gone.length && !isError) return null;

  const remove = (id: string) => onChange(used.filter((deposit) => deposit.advanceId !== id));
  const line = 'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm';

  return (
    <section className="space-y-2" aria-label="Deposits / العربون">
      {rows.map((row) => {
        const inUse = used.some((deposit) => deposit.advanceId === row.id);
        return (
          <div key={row.id} className={line}>
            <p className="flex min-w-0 items-start gap-2 text-slate-800">
              <HandCoins className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
              <span className="min-w-0"><bdi className="font-medium">{row.customer.name}</bdi> has a <span className="font-semibold tabular-nums">{formatMoney(row.free, row.currency)}</span> deposit</span>
            </p>
            {inUse
              ? <Button size="sm" variant="secondary" onClick={() => remove(row.id)}>Remove / إزالة</Button>
              : <Button size="sm" disabled={used.length >= MAX_SALE_DEPOSITS} onClick={() => onChange([...used, { advanceId: row.id, currency: row.currency, free: row.free }])}>Use it / استعمله</Button>}
          </div>
        );
      })}
      {gone.map((deposit) => (
        <div key={deposit.advanceId} role="alert" className={line}>
          <p className="text-amber-800">The {formatMoney(deposit.free, deposit.currency)} deposit can no longer be used. / لم يعد هذا العربون متاحًا.</p>
          <Button size="sm" variant="secondary" onClick={() => remove(deposit.advanceId)}>Remove / إزالة</Button>
        </div>
      ))}
      {isError && (
        <div role="status" className={line}>
          <p className="text-slate-700">Deposits could not be loaded. The sale can still be saved. / تعذّر تحميل العربون. يمكن حفظ البيع.</p>
          <Button size="sm" variant="secondary" onClick={() => void refetch()}>Retry</Button>
        </div>
      )}
    </section>
  );
}

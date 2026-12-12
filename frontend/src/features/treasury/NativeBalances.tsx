import { Money } from './TreasuryUI';

export type NativeBalance = { USD: string; LBP: string };
export function NativeBalances({ value }: { value?: NativeBalance }) {
  return value ? (
    <span className="inline-flex flex-wrap gap-x-3 gap-y-1 text-xs">
      <Money value={value.USD} currency="USD" />
      <Money value={value.LBP} currency="LBP" />
    </span>
  ) : null;
}
export function HeldFunds({
  advance,
  credit,
}: {
  advance?: NativeBalance;
  credit?: NativeBalance;
}) {
  return advance || credit ? (
    <div className="space-y-1 text-xs text-slate-600">
      {advance && (
        <p>
          Advance held / دفعة مسبقة محتفظ بها: <NativeBalances value={advance} />
        </p>
      )}
      {credit && (
        <p>
          Return credit / رصيد المرتجعات: <NativeBalances value={credit} />
        </p>
      )}
    </div>
  ) : null;
}

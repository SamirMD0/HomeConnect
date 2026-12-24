import { Link } from 'react-router-dom';
import { Landmark, ReceiptText, WalletCards } from 'lucide-react';
import { Badge, Card, CardHeader } from '../../../components/ui';
import { formatBusinessDate, formatMoney } from '../../customer-financial/utils/financial-format';
import type { SalesOrder } from '../types/sales-orders.types';
import { SETTLEMENT_LABELS } from '../utils/sales-order-labels';
import { salesOrderDisplayPaymentStatus } from '../utils/sales-order-status';
import { PaymentStatusChip } from './PaymentStatusChip';

export function PaymentSummaryCard({ order, actions }: { order: SalesOrder; actions?: React.ReactNode }) {
  const usedDeposit = Number(order.depositsApplied ?? 0) > 0;
  return <Card><CardHeader title="Payment / الدفع" icon={<WalletCards />} />{actions && <div className="mb-4 flex flex-wrap justify-end gap-2 empty:hidden">{actions}</div>}<div className={`grid gap-3 ${usedDeposit ? 'grid-cols-2' : 'grid-cols-3'}`}><Money label="Total" value={order.totalAmount} currency={order.currency} /><Money label="Paid at sale" value={order.paidAmount} currency={order.currency} />{usedDeposit && <Money label="Deposit" value={order.depositsApplied!} currency={order.currency} />}<Money label="Remaining" value={order.balanceAfterDeposits ?? order.remainingAmount} currency={order.currency} /></div><div className="mt-4 flex flex-wrap gap-2"><PaymentStatusChip status={salesOrderDisplayPaymentStatus(order)} /><Badge tone={order.settlement === 'NONE' ? 'neutral' : 'info'} icon={order.settlement === 'DEBT' ? <Landmark /> : <ReceiptText />}>{SETTLEMENT_LABELS[order.settlement]}</Badge></div>{(order.counterPayments ?? []).map((payment) => <Link key={payment.id} to={`/payments/${payment.id}/receipt`} className="mt-3 block text-sm font-semibold text-emerald-700">Print receipt / طباعة الإيصال</Link>)}{order.debt && <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3"><p className="text-sm font-semibold">Debt {formatMoney(order.debt.originalAmount, order.currency)}</p><p className="text-xs text-slate-500">Due {formatBusinessDate(order.debt.dueDate)} · {order.debt.status}</p></div>}{order.installmentPlan && <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3"><p className="text-sm font-semibold">Installment plan {formatMoney(order.installmentPlan.totalAmount, order.currency)}</p><p className="text-xs text-slate-500">Starts {formatBusinessDate(order.installmentPlan.startDate)} · {order.installmentPlan.status}</p></div>}</Card>;
}
function Money({ label, value, currency }: { label: string; value: string; currency: 'USD' | 'LBP' }) { return <div><p className="text-xs text-slate-500">{label}</p><p className="font-semibold tabular-nums text-slate-900">{formatMoney(value, currency)}</p></div>; }

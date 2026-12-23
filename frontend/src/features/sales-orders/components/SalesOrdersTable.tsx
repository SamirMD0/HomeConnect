import { ExternalLink, Landmark, ListChecks } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Badge, Card, Table } from '../../../components/ui';
import { formatBusinessDate, formatMoney } from '../../customer-financial/utils/financial-format';
import type { SalesOrder } from '../types/sales-orders.types';
import {
  salesOrderDisplayPaymentStatus,
  shouldShowSalesOrderSettlement,
} from '../utils/sales-order-status';
import { PaymentStatusChip } from './PaymentStatusChip';
import { BranchRowLabel } from '../../branches/scope/branch-ui';
import { SalesOrderStatusChip } from './SalesOrderStatusChip';

export function SalesOrdersTable({ orders }: { orders: SalesOrder[] }) {
  const navigate = useNavigate();
  const columns = [
    { header: 'Order ID', accessor: (order: SalesOrder) => <div><bdi dir="ltr" className="whitespace-nowrap font-semibold text-slate-900">{order.orderNumber}</bdi><BranchRowLabel branchId={order.branchId} /></div> },
    { header: 'Customer', accessor: (order: SalesOrder) => <div dir="auto"><p className="user-text font-medium text-slate-900">{order.customer?.name ?? 'Cash customer'}</p>{order.customer && <p className="text-xs text-slate-500">{order.customer.phone}</p>}</div> },
    { header: 'Dates', accessor: (order: SalesOrder) => <div className="whitespace-nowrap"><p>{formatBusinessDate(order.orderDate)}</p>{order.deliveryDate && <p className="text-xs text-slate-500">Delivery {formatBusinessDate(order.deliveryDate)}</p>}</div> },
    { header: 'Items', accessor: (order: SalesOrder) => <div><p className="user-text line-clamp-2 min-w-[9rem] max-w-[16rem] break-normal" dir="auto">{order.items[0]?.productNameSnapshot ?? '—'}{order.items.length > 1 ? ` +${order.items.length - 1}` : ''}</p><p className="text-xs text-slate-500">{order.items.reduce((sum, item) => sum + item.quantity, 0)} units</p></div> },
    { header: 'Amount', align: 'end' as const, accessor: (order: SalesOrder) => <span className="whitespace-nowrap font-semibold">{formatMoney(order.totalAmount, order.currency)}</span> },
    { header: 'Status', accessor: (order: SalesOrder) => <div className="flex flex-col items-start gap-1"><SalesOrderStatusChip status={order.fulfillmentStatus} /><PaymentStatusChip status={salesOrderDisplayPaymentStatus(order)} />{shouldShowSalesOrderSettlement(order) && <Badge tone="info" icon={<Landmark />}>{order.settlement}</Badge>}</div> },
  ];
  return <><div className="hidden md:block"><Table framed={false} data={orders} columns={columns} keyExtractor={(order) => order.id} onRowClick={(order) => navigate(`/sales-orders/${order.id}`)} rowActions={(order) => [{ label: 'View order', icon: ExternalLink, to: `/sales-orders/${order.id}` }]} rowActionsLabel={(order) => `Actions for ${order.orderNumber}`} /></div><div className="space-y-3 md:hidden">{orders.map((order) => <Card variant="interactive" dense key={order.id} onClick={() => navigate(`/sales-orders/${order.id}`)}><div className="flex items-start justify-between gap-3"><div><p className="font-bold text-slate-900">{order.orderNumber}</p><p className="user-text text-sm text-slate-600" dir="auto">{order.customer?.name ?? 'Cash customer'}</p><BranchRowLabel branchId={order.branchId} /></div><SalesOrderStatusChip status={order.fulfillmentStatus} /></div><div className="mt-3 flex flex-wrap items-center gap-2"><PaymentStatusChip status={salesOrderDisplayPaymentStatus(order)} /><span className="font-semibold tabular-nums">{formatMoney(order.totalAmount, order.currency)}</span></div><div className="mt-3 flex items-center gap-2 text-xs text-slate-500"><ListChecks className="h-4 w-4" />{order.items.length} lines · {formatBusinessDate(order.orderDate)}</div></Card>)}</div></>;
}

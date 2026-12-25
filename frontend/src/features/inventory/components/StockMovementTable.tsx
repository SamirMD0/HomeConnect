import { Link } from 'react-router-dom';
import { Table, titleColumn, type Column } from '../../../components/ui';
import { formatBusinessDate } from '../../customer-financial/utils/financial-format';
import type { StockMovement } from '../types/inventory.types';
import { movementTypeLabel } from './MovementHistory';

export const movementBranchName = (movement: StockMovement) => movement.branch?.name
  ?? (movement.branchId ? 'Branch unavailable' : movement.movementType.startsWith('UNASSIGNED_') ? 'Unassigned' : 'Before branch stock');

export const movementAuthor = ({ createdBy }: StockMovement) => createdBy
  ? `${createdBy.fullName}${createdBy.username ? ` (${createdBy.username})` : ''}`
  : 'System';

const sourceOrder = (movement: StockMovement) =>
  movement.salesFulfillmentMovement?.salesOrder ?? movement.salesFulfillmentReversalMovement?.salesOrder;

const columns: Column<StockMovement>[] = [
  { header: 'Date', accessor: (row) => <time className="whitespace-nowrap text-slate-600">{new Date(row.createdAt).toLocaleString('en-GB')}</time> },
  titleColumn({ header: 'Product', text: (row) => row.product?.name, name: (row) => <bdi dir="auto" className="user-text font-semibold text-slate-900">{row.product?.name ?? '—'}</bdi> }),
  {
    header: 'Type',
    accessor: (row) => {
      const order = sourceOrder(row);
      const receipt = row.receivingMetadata;
      return <div>
        <span className="font-medium">{movementTypeLabel(row.movementType)}</span>
        {order && <Link className="block text-xs font-semibold text-brand-700 hover:underline" to={`/sales-orders/${order.id}`}>Sales order {order.orderNumber}</Link>}
        {receipt && <span className="block text-xs text-slate-500">
          {receipt.supplierName ?? 'No supplier'}{receipt.referenceNumber ? ` · ${receipt.referenceNumber}` : ''} · {formatBusinessDate(receipt.receivedOn)}
          <Link className="block font-semibold text-brand-700 hover:underline" to={`/inventory/receiving/${receipt.receivingId}`}>View receiving</Link>
        </span>}
      </div>;
    },
  },
  { header: 'Branch', accessor: (row) => <div><bdi>{movementBranchName(row)}</bdi>{row.warehouse && <bdi className="block text-xs text-slate-500">{row.warehouse.name}</bdi>}</div> },
  { header: 'Before', align: 'end', accessor: 'quantityBefore' },
  {
    header: 'Change',
    align: 'end',
    accessor: (row) => <span dir="ltr" className={`font-semibold ${row.quantityChange > 0 ? 'text-brand-700' : row.quantityChange < 0 ? 'text-red-700' : 'text-slate-500'}`}>{row.quantityChange > 0 ? '+' : ''}{row.quantityChange}</span>,
  },
  { header: 'After', align: 'end', accessor: 'quantityAfter' },
  {
    header: 'Reason',
    accessor: (row) => <div className="min-w-[10rem] max-w-[18rem]">
      <p className="user-text" dir="auto">{row.reason}</p>
      {row.note && <p className="user-text text-xs text-slate-500" dir="auto">{row.note}</p>}
    </div>,
  },
  { header: 'By', accessor: (row) => <bdi className="text-slate-600">{movementAuthor(row)}</bdi> },
];

export function StockMovementTable({ movements }: { movements: StockMovement[] }) {
  return <Table
    framed={false}
    data={movements}
    columns={columns}
    keyExtractor={(row) => row.id}
    emptyState={<p className="p-8 text-center text-sm text-slate-500">No stock movements</p>}
  />;
}

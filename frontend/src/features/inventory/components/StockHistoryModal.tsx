import { useState } from 'react';
import { Modal, Pagination } from '../../../components/ui';
import { useStockMovements } from '../hooks/useInventory';
import { StockError } from './BranchStock';
import { MovementHistory } from './MovementHistory';

/** Every recorded change for one product, in the branch view chosen at the top of the app. */
export function StockHistoryModal({ product, onClose }: { product: { id: string; name: string }; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const movements = useStockMovements({ productId: product.id, page, pageSize: 10 });
  const totalPages = movements.data?.pagination?.totalPages;
  if (totalPages !== undefined && page > Math.max(1, totalPages)) setPage(Math.max(1, totalPages));
  return <Modal isOpen onClose={onClose} size="lg" title="Stock history" description={product.name}>
    {movements.isLoading ? <p role="status">Loading history…</p>
      : movements.isError ? <StockError error={movements.error} />
        : <MovementHistory movements={movements.data?.items ?? []} />}
    <Pagination currentPage={page} totalPages={totalPages ?? 1} onPageChange={setPage} />
  </Modal>;
}

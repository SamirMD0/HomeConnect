import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft } from 'lucide-react';
import toast from 'react-hot-toast';
import { Button, FormField, Input, Select } from '../../../components/ui';
import { GuardedModal } from '../../../components/ui/GuardedModal';
import { useSingleSubmit } from '../../../components/ui/useSingleSubmit';
import { RecordBranchLine } from '../../branches/scope/branch-ui';
import { createClientIdempotencyKey } from '../../customer-financial/utils/idempotency-key';
import { ProductPicker } from '../../products/components/ProductPicker';
import { saveError } from '../../sales-orders/utils/sales-errors';
import { PlaceError, SHOP_FLOOR, useProductPlaces, usePlaces } from './places';
import { invalidateStockQueries, warehousesApi } from './warehouses.api';

const FLOOR = 'floor';
const CHECK = { en: 'Check the move history', ar: 'تحقق من سجل النقل' };

interface Props {
  /** The branch whose places the stock moves between. */
  branchId: string;
  /** Left out, the dialog asks for the product. */
  product?: { id: string; name: string };
  /** A warehouse the move starts from, when opened from one. */
  fromWarehouseId?: string;
  onClose: () => void;
}

/** Moves pieces between the shop floor and a warehouse of one branch. All staff, no approval. */
export function MoveStockDialog({ branchId, product, fromWarehouseId, onClose }: Props) {
  const client = useQueryClient();
  const [chosen, setChosen] = useState(product);
  const [from, setFrom] = useState(fromWarehouseId ?? FLOOR);
  // Out of a warehouse, the shop floor is where it goes; off the floor, the person says which warehouse.
  const [to, setTo] = useState(fromWarehouseId ? FLOOR : '');
  const [quantity, setQuantity] = useState('');
  const request = useRef<{ signature: string; key: string } | null>(null);
  const once = useSingleSubmit();
  const branch = usePlaces(branchId);
  const held = useProductPlaces(chosen?.id, branchId);
  const places = [{ id: FLOOR, name: SHOP_FLOOR }, ...branch.warehouses];
  const holds = (id: string) => held.held(id === FLOOR ? '' : id);
  const units = Number(quantity);
  const available = holds(from);
  const tooMany = available !== undefined && units > available;
  const valid = Boolean(chosen && to && from !== to && /^\d+$/.test(quantity) && units > 0 && !tooMany && !held.blocked && !branch.blocked);

  const mutation = useMutation({ mutationFn: (input: Parameters<typeof warehousesApi.move>[1]) => warehousesApi.move(branchId, input) });
  const submit = () => once(async () => {
    if (!valid || !chosen) return;
    const move = { productId: chosen.id, quantity: units, fromWarehouseId: from === FLOOR ? null : from, toWarehouseId: to === FLOOR ? null : to };
    // A retry of the same move keeps its key, so it can never happen twice.
    const signature = JSON.stringify([branchId, move]);
    if (request.current?.signature !== signature) request.current = { signature, key: createClientIdempotencyKey('warehouse-move') };
    try {
      await mutation.mutateAsync({ ...move, idempotencyKey: request.current.key });
    } catch {
      // Shown from the mutation's own state; a lost answer may have moved it, so read the places again.
      void invalidateStockQueries(client);
      return;
    }
    request.current = null;
    toast.success('Stock moved');
    void invalidateStockQueries(client);
    onClose();
  })();

  return <GuardedModal isOpen onClose={onClose} busy={mutation.isPending} title="Move stock" description={product?.name}>
    <form onSubmit={(event) => { event.preventDefault(); void submit(); }} noValidate className="space-y-4">
      <RecordBranchLine branchId={branchId} />
      {!product && <div className="space-y-1">
        <p className="text-sm font-semibold text-slate-700">Product</p>
        {chosen
          ? <div className="flex items-center justify-between gap-3 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm"><bdi className="min-w-0 font-semibold">{chosen.name}</bdi><Button size="sm" variant="ghost" onClick={() => setChosen(undefined)}>Change</Button></div>
          // Enter ends a product search; it must not save the move.
          : <div onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}><ProductPicker english hideResultsUntilSearch selectedProductId={null} onSelect={(value) => { if (value) setChosen({ id: value.id, name: value.name }); }} /></div>}
      </div>}
      <PlaceError places={branch} />
      {!branch.blocked && <PlaceError places={held} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="From">{(field) => <Select {...field} value={from} onChange={(event) => {
          const next = event.target.value;
          setFrom(next);
          if (next !== FLOOR && (!to || to === next)) setTo(FLOOR);
        }}>
          {places.map((row) => <option key={row.id} value={row.id}>{row.name}{holds(row.id) === undefined ? '' : ` (${holds(row.id)})`}</option>)}
        </Select>}</FormField>
        <FormField label="To" error={to && from === to ? 'Choose two different places' : undefined}>{(field) => <Select {...field} value={to} onChange={(event) => setTo(event.target.value)}>
          <option value="">Choose a place</option>
          {places.map((row) => <option key={row.id} value={row.id}>{row.name}{holds(row.id) === undefined ? '' : ` (${holds(row.id)})`}</option>)}
        </Select>}</FormField>
      </div>
      <FormField label="Quantity" hint={available === undefined ? undefined : `${available} there now`} error={tooMany ? `Only ${available} there` : undefined}>
        {(field) => <Input {...field} type="number" inputMode="numeric" min={1} step={1} value={quantity} onChange={(event) => setQuantity(event.target.value)} />}
      </FormField>
      {chosen && held.stock && <p className="text-sm text-slate-600">Branch total <strong className="tabular-nums">{held.stock.total}</strong> stays the same.</p>}
      {mutation.isError && <p role="alert" dir="auto" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{saveError(mutation.error, CHECK, 'The stock was not moved')}</p>}
      <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
        <Button variant="secondary" data-discards onClick={onClose}>Cancel</Button>
        <Button type="submit" icon={<ArrowRightLeft />} disabled={!valid} isLoading={mutation.isPending}>Move</Button>
      </div>
    </form>
  </GuardedModal>;
}

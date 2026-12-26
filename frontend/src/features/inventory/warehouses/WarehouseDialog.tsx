import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Button, FormField, Input } from '../../../components/ui';
import { GuardedModal } from '../../../components/ui/GuardedModal';
import { useSingleSubmit } from '../../../components/ui/useSingleSubmit';
import { RecordBranchLine } from '../../branches/scope/branch-ui';
import { saveError } from '../../sales-orders/utils/sales-errors';
import { invalidateStockQueries, warehousesApi, type WarehouseInput, type WarehouseRow } from './warehouses.api';

const CHECK = { en: 'Check the warehouse list', ar: 'تحقق من قائمة المستودعات' };

/** Add and edit are the same form. Admin only; the server checks it again. */
export function WarehouseDialog({ warehouse, branchName, onClose }: { warehouse?: WarehouseRow; branchName?: string; onClose: () => void }) {
  const client = useQueryClient();
  const [name, setName] = useState(warehouse?.name ?? '');
  const [contact, setContact] = useState(warehouse?.contact ?? '');
  const [phone, setPhone] = useState(warehouse?.phone ?? '');
  const [capacity, setCapacity] = useState(warehouse?.capacity ? String(warehouse.capacity) : '');
  const [isActive, setActive] = useState(warehouse?.isActive ?? true);
  const [problem, setProblem] = useState<{ name?: string; capacity?: string }>({});
  const once = useSingleSubmit();
  const mutation = useMutation({ mutationFn: (input: WarehouseInput) => warehouse ? warehousesApi.update(warehouse, input) : warehousesApi.create(input) });
  const submit = once(async (event: React.FormEvent) => {
    event.preventDefault();
    const next = {
      name: name.trim() ? undefined : 'A warehouse needs a name',
      capacity: !capacity.trim() || /^[1-9]\d{0,8}$/.test(capacity.trim()) ? undefined : 'Enter a whole number of pieces, or leave it empty',
    };
    setProblem(next);
    if (next.name || next.capacity) return;
    try {
      await mutation.mutateAsync({ name: name.trim(), contact: contact.trim() || null, phone: phone.trim() || null, capacity: capacity.trim() ? Number(capacity) : null, isActive });
    } catch {
      return; // Shown from the mutation's own state; what was typed stays.
    }
    toast.success(warehouse ? 'Warehouse saved' : 'Warehouse added');
    void invalidateStockQueries(client);
    onClose();
  });

  return <GuardedModal isOpen onClose={onClose} busy={mutation.isPending} title={warehouse ? 'Edit warehouse' : 'Add warehouse'}>
    <form onSubmit={submit} noValidate className="space-y-4">
      {warehouse ? <RecordBranchLine branchId={warehouse.branchId} /> : branchName && <p className="text-sm text-slate-600">In branch <bdi className="font-semibold">{branchName}</bdi></p>}
      <FormField label="Name" required error={problem.name}>{(field) => <Input {...field} userText maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />}</FormField>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Contact person">{(field) => <Input {...field} userText maxLength={120} value={contact} onChange={(event) => setContact(event.target.value)} />}</FormField>
        <FormField label="Phone">{(field) => <Input {...field} type="tel" dir="ltr" maxLength={40} value={phone} onChange={(event) => setPhone(event.target.value)} />}</FormField>
      </div>
      <FormField label="Capacity in pieces (optional)" hint="For information only. Nothing is refused above it." error={problem.capacity}>
        {(field) => <Input {...field} inputMode="numeric" value={capacity} onChange={(event) => setCapacity(event.target.value)} />}
      </FormField>
      <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
        <input type="checkbox" checked={isActive} onChange={(event) => setActive(event.target.checked)} /> Active
      </label>
      {mutation.isError && <p role="alert" dir="auto" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{saveError(mutation.error, CHECK, 'The warehouse was not saved')}</p>}
      <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
        <Button variant="secondary" data-discards onClick={onClose}>Cancel</Button>
        <Button type="submit" isLoading={mutation.isPending}>Save</Button>
      </div>
    </form>
  </GuardedModal>;
}

import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Ban, PackageX, X } from 'lucide-react';
import { Button, FormField, Input, Modal, Select, Textarea } from '../../../components/ui';
import { createClientIdempotencyKey } from '../../customer-financial/utils/idempotency-key';
import { kindLabels, stockExceptionsApi, type StockExceptionKind } from '../api/stock-exceptions.api';
import { StockError, useStockBranch } from './BranchStock';
import { PlaceField, usePlaceChoice, useProductPlaces } from '../warehouses/places';

interface Props {
  productId: string;
  productName: string;
  /** Sellable units in the chosen branch; a report can never take more. */
  available: number;
  kind: StockExceptionKind | null;
  onClose: () => void;
}

/**
 * Takes units out of sellable stock into a Missing or Not sellable list. The
 * units keep their value (no journal) until an admin closes the entry.
 */
export function ReportStockExceptionDialog({ productId, productName, available, kind, onClose }: Props) {
  const scope = useStockBranch();
  const client = useQueryClient();
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState<'WAITING_REPAIR' | 'SENT_TO_SUPPLIER'>('WAITING_REPAIR');
  const request = useRef<{ signature: string; key: string } | null>(null);
  const places = useProductPlaces(productId, scope.branchId, Boolean(kind));
  const [place, setPlace] = usePlaceChoice(scope.branchId);
  const sellable = place ? places.held(place) ?? 0 : places.has ? places.stock?.shopFloor ?? available : available;
  useEffect(() => { if (kind) { setPlace(''); setQuantity('1'); setReason(''); setNotes(''); setStatus('WAITING_REPAIR'); request.current = null; } }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const saving = useRef(false);
  const mutation = useMutation({
    onSettled: () => { saving.current = false; },
    mutationFn: stockExceptionsApi.report,
    onSuccess: async () => {
      await Promise.all([client.invalidateQueries({ queryKey: ['inventory'] }), client.invalidateQueries({ queryKey: ['products'] }), client.invalidateQueries({ queryKey: ['new-sale'] })]);
      toast.success(kind === 'MISSING' ? 'Reported as missing' : 'Marked not sellable');
      onClose();
    },
  });
  const units = Number(quantity);
  const valid = Boolean(kind) && /^\d+$/.test(quantity) && units >= 1 && units <= sellable && reason.trim().length > 0 && !places.blocked && !places.gone(place);
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!valid || !kind || saving.current) return;
    saving.current = true;
    const input = { productId, kind, quantity: units, reason: reason.trim(), notes: notes.trim() || null, ...(kind === 'NOT_SELLABLE' ? { status } : {}), ...(place && { warehouseId: place }) };
    const signature = JSON.stringify({ ...input, branch: scope.branchId });
    if (request.current?.signature !== signature) request.current = { signature, key: createClientIdempotencyKey('stock-exception') };
    mutation.mutate({ ...input, idempotencyKey: request.current.key });
  };
  const missing = kind === 'MISSING';
  return <Modal isOpen={Boolean(kind)} onClose={onClose} size="md" title={kind ? kindLabels[kind] : ''}
    description={`${productName} · ${scope.selectedBranch?.name ?? ''}`}
    footer={<><Button variant="secondary" icon={<X />} onClick={onClose}>Cancel</Button><Button type="submit" form="stock-exception-report" variant={missing ? 'danger' : 'primary'} icon={missing ? <PackageX /> : <Ban />} disabled={!valid} isLoading={mutation.isPending}>{missing ? 'Report missing' : 'Set aside'}</Button></>}>
    <form id="stock-exception-report" onSubmit={submit} className="space-y-4">
      <p className={missing ? 'rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900' : 'rounded-lg border border-brand-200 bg-brand-50 p-3 text-sm text-brand-900'}>
        {missing
          ? 'These units leave sellable stock now. Their value stays on the books until an admin closes the entry as found, a sale or lost.'
          : 'These units leave sellable stock until they are back in stock or written off. Their value does not change.'}
      </p>
      <PlaceField places={places} value={place} onChange={setPlace} label="Taken from" />
      <FormField label="Units" required hint={`Sellable here: ${sellable}`}>{field => <Input {...field} type="number" min={1} max={sellable} step={1} required value={quantity} onChange={e => setQuantity(e.target.value)} />}</FormField>
      {!missing && <FormField label="Status" required>{field => <Select {...field} value={status} onChange={e => setStatus(e.target.value as typeof status)}><option value="WAITING_REPAIR">Waiting for repair</option><option value="SENT_TO_SUPPLIER">Sent to supplier</option></Select>}</FormField>}
      <FormField label="Reason" required>{field => <Textarea {...field} dir="auto" maxLength={1000} required value={reason} onChange={e => setReason(e.target.value)} />}</FormField>
      <FormField label="Notes (optional)">{field => <Textarea {...field} dir="auto" maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} />}</FormField>
      {sellable < 1 && <p role="alert" className="text-sm text-amber-900">{places.has ? `No sellable units in ${places.name(place)}.` : 'No sellable units in this branch.'}</p>}
      {mutation.isError && <StockError error={mutation.error} />}
    </form>
  </Modal>;
}

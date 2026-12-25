import React, { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { StockScopeNote, useStockBranch } from './BranchStock';
import { createClientIdempotencyKey } from '../../customer-financial/utils/idempotency-key';
import { Button, FormField, Input, Modal, Textarea } from '../../../components/ui';
import { useCreateStockMovement } from '../hooks/useInventory';
import { PlaceField, usePlaceChoice, useProductPlaces } from '../warehouses/places';
import type { WiredStockMovementType } from '../types/inventory.types';
import { movementAfter, movementLabels, validateMovementForm } from '../utils/stock-movement';

interface Props {
  productId: string;
  productName: string;
  currentQuantity: number;
  type: WiredStockMovementType | null;
  onClose: () => void;
}

export const StockMovementDialog: React.FC<Props> = ({ productId, productName, currentQuantity, type, onClose }) => {
  const scope = useStockBranch();
  const request = useRef<{ signature: string; key: string } | null>(null);
  const mutation = useCreateStockMovement();
  const saving = useRef(false);
  const [quantity, setQuantity] = useState<number | ''>('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState('');
  const places = useProductPlaces(productId, scope.branchId, Boolean(type));
  const [place, setPlace] = usePlaceChoice(scope.branchId);

  useEffect(() => {
    if (!type) return;
    request.current = null;
    setQuantity(''); setReason(''); setNote(''); setErrors({}); setServerError(''); setPlace('');
  }, [type]); // eslint-disable-line react-hooks/exhaustive-deps

  // A count with no warehouse counts the whole branch; every other change with none is made on the shop floor.
  const counting = type === 'STOCK_COUNT';
  const now = place ? places.held(place) ?? 0 : !counting && places.has ? places.stock?.shopFloor ?? currentQuantity : currentQuantity;
  const after = useMemo(() => type && quantity !== '' ? movementAfter(type, now, quantity) : null, [type, quantity, now]);
  const placeUnknown = places.blocked || places.gone(place);
  if (!type) return null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!scope.canWrite || placeUnknown) return;
    const parsed = quantity === '' ? Number.NaN : quantity;
    const submittedReason = type === 'STOCK_COUNT' ? 'Physical stock count' : reason.trim();
    const nextErrors = validateMovementForm(type, parsed, submittedReason);
    if (after != null && after < 0) nextErrors.quantity = `Cannot reduce ${now} by ${parsed}`;
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length || saving.current) return;
    saving.current = true;
    setServerError('');
    const signature = JSON.stringify([productId, scope.branchId, type, parsed, now, place, submittedReason, note.trim()]);
    if (request.current?.signature !== signature) request.current = { signature, key: createClientIdempotencyKey('stock') };
    try {
      const result = await mutation.mutateAsync({ productId, input: {
        idempotencyKey: request.current.key,
        movementType: type,
        quantity: parsed,
        // Without a warehouse the server compares the branch total.
        expectedBefore: place ? now : currentQuantity,
        ...(place && { warehouseId: place }),
        reason: submittedReason,
        note: note.trim() || null,
      } });
      toast.success(result.message ?? 'Stock updated');
      onClose();
    } catch (error) {
      setServerError(axios.isAxiosError(error) ? error.response?.data?.error?.message ?? 'Stock action failed' : 'Stock action failed');
    } finally {
      saving.current = false;
    }
  };

  return <Modal isOpen onClose={onClose} title={movementLabels[type]} description={productName}
    footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="stock-movement-form" variant={type === 'MANUAL_REMOVE' || type === 'DAMAGE_LOSS' ? 'danger' : 'primary'} disabled={!scope.canWrite || placeUnknown} isLoading={mutation.isPending}>{mutation.isPending ? 'Saving…' : 'Confirm'}</Button></>}>
    <form id="stock-movement-form" onSubmit={submit} noValidate className="space-y-4">
      <StockScopeNote />
      {serverError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" dir="auto">{serverError}</p>}
      <PlaceField places={places} value={place} onChange={setPlace} {...(counting && { floorLabel: 'Whole branch', floorHeld: currentQuantity, label: 'Count' })} />
      <FormField label={counting ? places.has ? place ? `Counted in ${places.name(place)}` : 'Counted in the whole branch' : 'Counted in this branch' : 'Quantity'} required error={errors.quantity}>{field => <Input {...field} type="number" min="0" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value === '' ? '' : Number(event.target.value))} />}</FormField>
      <dl className={`grid grid-cols-2 gap-3 rounded-lg border p-3 text-center ${after != null && after < 0 ? 'border-red-300 bg-red-50 text-red-700' : 'border-brand-200 bg-brand-50 text-brand-800'}`}>
        <div><dt className="text-xs">Now</dt><dd className="text-lg font-bold tabular-nums">{now}</dd></div>
        <div><dt className="text-xs">After saving</dt><dd className="text-lg font-bold tabular-nums">{after ?? '—'}</dd></div>
      </dl>
      {type !== 'STOCK_COUNT' && <FormField label="Reason" required error={errors.reason}>{field => <Textarea {...field} dir="auto" value={reason} onChange={(event) => setReason(event.target.value)} />}</FormField>}
      <FormField label="Note (optional)">{field => <Textarea {...field} dir="auto" value={note} onChange={(event) => setNote(event.target.value)} />}</FormField>
    </form>
  </Modal>;
};

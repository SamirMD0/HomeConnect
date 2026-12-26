import React, { FormEvent, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { StockScopeNote, useStockBranch } from './BranchStock';
import { Button, FormField, Input, Modal, Textarea } from '../../../components/ui';
import { useVerifyOpeningCount } from '../hooks/useInventory';
import { PlaceField, usePlaceChoice, usePlaces } from '../warehouses/places';

interface Props {
  productId: string;
  productName: string;
  open: boolean;
  onClose: () => void;
}

export function validateOpeningCountForm(
  verifiedCount: number,
  reason: string
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!Number.isInteger(verifiedCount) || verifiedCount < 0) errors.verifiedCount = 'Enter a non-negative whole count';
  if (!reason.trim()) errors.reason = 'Reason is required';
  return errors;
}

export const VerifyOpeningCountDialog: React.FC<Props> = ({ productId, productName, open, onClose }) => {
  const scope = useStockBranch();
  const mutation = useVerifyOpeningCount();
  const saving = useRef(false);
  const [verifiedCount, setVerifiedCount] = useState<number | ''>('');
  const [reason, setReason] = useState('Physical opening count');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState('');
  const places = usePlaces(scope.branchId, open);
  const [place, setPlace] = usePlaceChoice(scope.branchId);
  const placeUnknown = places.blocked || places.gone(place);

  useEffect(() => {
    if (!open) return;
    setVerifiedCount('');
    setReason('Physical opening count');
    setNote('');
    setErrors({});
    setServerError('');
    setPlace('');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!scope.canWrite || placeUnknown) return;
    const parsedCount = verifiedCount === '' ? Number.NaN : verifiedCount;
    const nextErrors = validateOpeningCountForm(parsedCount, reason);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length || saving.current) return;
    saving.current = true;
    setServerError('');
    try {
      await mutation.mutateAsync({ productId, input: {
        verifiedCount: parsedCount,
        reason: reason.trim(),
        note: note.trim() || null,
        ...(place && { warehouseId: place }),
      } });
      toast.success('Opening count verified');
      onClose();
    } catch (error) {
      setServerError(axios.isAxiosError(error)
        ? error.response?.data?.error?.message ?? 'Opening count verification failed'
        : 'Opening count verification failed');
    } finally {
      saving.current = false;
    }
  };

  return <Modal isOpen onClose={onClose} title="Verify Opening Count" description={productName}
    footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="opening-count-form" disabled={!scope.canWrite || placeUnknown} isLoading={mutation.isPending}>{mutation.isPending ? 'Verifying…' : 'Verify Opening Count'}</Button></>}>
    <form id="opening-count-form" onSubmit={submit} noValidate className="space-y-4">
      <StockScopeNote />
      {serverError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" dir="auto">{serverError}</p>}
      <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">Physically count this product before confirming. Zero is valid for an empty shelf</p>
      <PlaceField places={places} value={place} onChange={setPlace} label="Count into" />
      <FormField label="Verified count" required error={errors.verifiedCount}>{field => <Input {...field} type="number" min="0" step="1" value={verifiedCount} onChange={(event) => setVerifiedCount(event.target.value === '' ? '' : Number(event.target.value))} />}</FormField>
      <dl className="grid grid-cols-2 gap-3 rounded-lg border border-brand-200 bg-brand-50 p-3 text-center text-brand-800">
        <div><dt className="text-xs">Now</dt><dd className="text-lg font-bold tabular-nums">0</dd></div>
        <div><dt className="text-xs">After saving</dt><dd className="text-lg font-bold tabular-nums">{verifiedCount === '' ? '—' : verifiedCount}</dd></div>
      </dl>
      <FormField label="Reason" required error={errors.reason}>{field => <Textarea {...field} dir="auto" value={reason} onChange={(event) => setReason(event.target.value)} />}</FormField>
      <FormField label="Note (optional)">{field => <Textarea {...field} dir="auto" value={note} onChange={(event) => setNote(event.target.value)} />}</FormField>
    </form>
  </Modal>;
};

import React, { FormEvent, useState } from 'react';
import toast from 'react-hot-toast';
import { Modal } from '../../../components/ui/Modal';
import { businessLabels } from '../../../shared/labels/business-labels';
import { useArchiveProduct } from '../hooks/useProducts';
import { Product } from '../types/product.types';
import { normalizeProductError } from '../utils/product-form-errors';

/** A plain confirm: admins are not asked for a reason or a password. */
export const ProductArchiveDialog: React.FC<{ product: Product | null; onClose: () => void }> = ({ product, onClose }) => {
  const mutation = useArchiveProduct();
  const [error, setError] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!product) return;
    mutation.mutate({ id: product.id, input: {} }, {
      onSuccess: () => { toast.success('Product archived / تم أرشفة المنتج'); onClose(); },
      onError: (failure) => setError(normalizeProductError(failure).message),
    });
  };
  return <Modal isOpen={Boolean(product)} onClose={onClose} title={businessLabels.product.archiveProduct}>
    <form onSubmit={submit} className="space-y-4">
      <p className="text-base font-semibold text-slate-900" dir="auto">Archive {product?.name}?</p>
      <p className="text-sm text-slate-600">Archived products remain in history but cannot be selected for new service jobs / يبقى المنتج في السجل ولا يمكن اختياره لطلب صيانة جديد.</p>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" onClick={onClose} className="rounded-lg border px-4 py-2">{businessLabels.common.cancel}</button><button disabled={mutation.isPending} className="rounded-lg bg-red-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{businessLabels.product.archiveProduct}</button></div>
    </form>
  </Modal>;
};

import { displayModel } from '../../../../../shared/product-model';
import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { portalToBody } from '../../../components/ui/portal';
import { ProductInventoryPanel } from './ProductInventoryPanel';
import { useProductInventory } from '../hooks/useInventory';

export const InventoryProductDrawer: React.FC<{ productId: string | null; onClose: () => void; onShowHistory?: (productName: string) => void }> = ({ productId, onClose, onShowHistory }) => {
  const dialog = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  const inventory = useProductInventory(productId ?? '');
  useEffect(() => {
    if (!productId) return;
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); }
      if (event.key !== 'Tab') return;
      const elements = Array.from(dialog.current?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]') ?? []);
      const first = elements[0], last = elements.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('keydown', close); previous?.focus(); };
  }, [productId]);
  if (!productId) return null;
  return portalToBody(<div className="fixed inset-0 z-40"><button type="button" aria-label="Close inventory details" onClick={onClose} className="absolute inset-0 bg-slate-900/40" /><aside ref={dialog} role="dialog" aria-modal="true" aria-label="Inventory details" className="absolute inset-y-0 end-0 flex w-full max-w-xl flex-col bg-white shadow-2xl"><header className="flex items-start justify-between border-b border-slate-200 px-5 py-4"><div><p className="text-xs font-semibold uppercase text-brand-700">Inventory</p><h2 className="user-text mt-1 text-xl font-bold" dir="auto">{inventory.data?.product.name ?? 'Loading…'}</h2><p className="font-mono text-xs text-slate-500">{displayModel(inventory.data?.product)}</p></div><button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button></header><div className="flex-1 overflow-y-auto p-5"><ProductInventoryPanel productId={productId} onShowHistory={onShowHistory} /></div></aside></div>);
};

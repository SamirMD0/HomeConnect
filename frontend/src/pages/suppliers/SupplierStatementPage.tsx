import { FormEvent, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { DetailHeader, EmptyState, SkeletonText, buttonClasses } from '../../components/ui';
import { DocumentActions } from '../../features/documents/components/DocumentActions';
import { DocumentPrintStyles } from '../../features/documents/components/DocumentPrintStyles';
import { SupplierStatementDocument } from '../../features/documents/components/SupplierStatementDocument';
import { useBusinessSettings } from '../../features/documents/hooks/useBusinessSettings';
import { useSupplierStatement } from '../../features/documents/hooks/useCustomerStatement';

export function SupplierStatementPage() {
  const { id = '' } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const today = new Date().toISOString().slice(0, 10);
  const from = searchParams.get('from') ?? `${today.slice(0, 4)}-01-01`;
  const to = searchParams.get('to') ?? today;
  const [draftFrom, setDraftFrom] = useState(from);
  const [draftTo, setDraftTo] = useState(to);
  // Back and forward change the range in the address: the fields follow it.
  useEffect(() => { setDraftFrom(from); setDraftTo(to); }, [from, to]);
  const statement = useSupplierStatement(id, from, to);
  const business = useBusinessSettings();
  const applyRange = (event: FormEvent) => {
    event.preventDefault();
    if (draftFrom <= draftTo) setSearchParams({ from: draftFrom, to: draftTo });
  };

  if (statement.isLoading || business.isLoading) {
    return <div className="mx-auto max-w-4xl rounded-lg bg-white p-6"><SkeletonText lines={8} /></div>;
  }
  if (statement.isError || business.isError || !statement.data || !business.data) {
    return <EmptyState title="Statement unavailable / كشف الحساب غير متوفر" description="The statement could not be loaded. Check the dates and try again." />;
  }
  return (
    <div className="document-route space-y-4">
      <DocumentPrintStyles />
      <div className="no-print mx-auto max-w-[210mm] space-y-3">
        <DetailHeader
          backTo={`/suppliers/${id}`}
          backLabel="Supplier / المورّد"
          title="Supplier statement / كشف حساب مورّد"
          subtitle={<bdi>{statement.data.supplier.name}</bdi>}
          actions={<DocumentActions fileName={`supplier-statement-${statement.data.supplier.id}-${from}-${to}.pdf`} />}
        />
        <form className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white/85 p-4" onSubmit={applyRange}>
          <label className="text-xs font-semibold text-slate-600">From / من<input className="mt-1 block h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm" type="date" value={draftFrom} onChange={(event) => setDraftFrom(event.target.value)} /></label>
          <label className="text-xs font-semibold text-slate-600">To / إلى<input className="mt-1 block h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm" type="date" value={draftTo} onChange={(event) => setDraftTo(event.target.value)} /></label>
          <button className={buttonClasses('secondary')} type="submit" disabled={!draftFrom || !draftTo || draftFrom > draftTo}>Apply / تطبيق</button>
        </form>
      </div>
      <SupplierStatementDocument statement={statement.data} business={business.data} />
    </div>
  );
}

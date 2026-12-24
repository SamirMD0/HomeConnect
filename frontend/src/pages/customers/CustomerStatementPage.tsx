import { FormEvent, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { DetailHeader, EmptyState, SkeletonText, buttonClasses } from '../../components/ui';
import { CustomerStatementDocument } from '../../features/documents/components/CustomerStatementDocument';
import { DocumentActions } from '../../features/documents/components/DocumentActions';
import { DocumentPrintStyles } from '../../features/documents/components/DocumentPrintStyles';
import { todayAsBusinessDate } from '../../features/customer-financial/utils/business-date';
import { useBusinessSettings } from '../../features/documents/hooks/useBusinessSettings';
import { useCustomerStatement } from '../../features/documents/hooks/useCustomerStatement';

export function CustomerStatementPage() {
  const { id = '' } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  // The shop's day, not the UTC one: just after midnight those differ.
  const today = todayAsBusinessDate();
  const from = searchParams.get('from') ?? `${today.slice(0, 4)}-01-01`;
  const to = searchParams.get('to') ?? today;
  const [draftFrom, setDraftFrom] = useState(from);
  const [draftTo, setDraftTo] = useState(to);
  // Back and forward change the range in the address: the fields follow it.
  useEffect(() => { setDraftFrom(from); setDraftTo(to); }, [from, to]);
  const statement = useCustomerStatement(id, from, to);
  const business = useBusinessSettings();
  const applyRange = (event: FormEvent) => { event.preventDefault(); if (draftFrom <= draftTo) setSearchParams({ from: draftFrom, to: draftTo }); };

  if (statement.isLoading || business.isLoading) return <div className="mx-auto max-w-4xl rounded-lg bg-white p-8"><SkeletonText lines={10} /></div>;
  if (statement.isError || business.isError || !statement.data || !business.data) {
    return <EmptyState title="Statement unavailable / كشف الحساب غير متوفر" description="The customer statement or business settings could not be loaded." action={<Link to={`/customers/${id}`} className={buttonClasses('secondary')}>Back / رجوع</Link>} />;
  }
  return (
    <div className="document-route space-y-4">
      <DocumentPrintStyles />
      <div className="no-print mx-auto max-w-[210mm] space-y-3">
        <DetailHeader
          backTo={`/customers/${id}`}
          backLabel="Customer / الزبون"
          title="Customer statement / كشف حساب زبون"
          subtitle={<bdi>{statement.data.customer.name}</bdi>}
          actions={<DocumentActions fileName={`statement-${statement.data.customer.id}-${from}-${to}.pdf`} />}
        />
        <form className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white/85 p-4" onSubmit={applyRange}>
          <label className="text-xs font-semibold text-slate-600">From / من<input className="mt-1 block h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm" type="date" value={draftFrom} onChange={(event) => setDraftFrom(event.target.value)} /></label>
          <label className="text-xs font-semibold text-slate-600">To / إلى<input className="mt-1 block h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm" type="date" value={draftTo} onChange={(event) => setDraftTo(event.target.value)} /></label>
          <button className={buttonClasses('secondary')} type="submit" disabled={!draftFrom || !draftTo || draftFrom > draftTo}>Apply / تطبيق</button>
        </form>
      </div>
      <CustomerStatementDocument statement={statement.data} business={business.data} />
    </div>
  );
}

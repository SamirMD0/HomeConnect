import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { SupplierBills } from '../../features/suppliers/components/SupplierBills';
import { Button, DetailHeader, FactGroup, TablePanel, Tabs } from '../../components/ui';
import { Pagination } from '../../components/ui/Pagination';
import { SupplierActionDialog } from '../../features/suppliers/components/SupplierActionDialog';
import { SupplierFormDialog } from '../../features/suppliers/components/SupplierFormDialog';
import { SupplierPurchaseFormDialog } from '../../features/suppliers/components/SupplierPurchaseFormDialog';
import { SupplierStatusBadge } from '../../features/suppliers/components/SupplierStatusBadge';
import { SupplierSummaryCards } from '../../features/suppliers/components/SupplierSummaryCards';
import { SupplierTransactionFormDialog, type SupplierTransactionPrefill } from '../../features/suppliers/components/SupplierTransactionFormDialog';
import { SupplierTransactionTable } from '../../features/suppliers/components/SupplierTransactionTable';
import { useSupplierMutations, useSupplierTransactionMutations } from '../../features/suppliers/hooks/useSupplierMutations';
import { useSupplier, useSupplierAudit, useSupplierTransactions } from '../../features/suppliers/hooks/useSuppliers';
import { ProtectedActionInput, SupplierTransaction } from '../../features/suppliers/types/supplier.types';
import { useAuth } from '../../hooks/useAuth';
import { SupplierStatementPanel } from '../../features/documents/components/SupplierStatementPanel';
import { SupplierReceivingHistory } from '../../features/inventory/receiving/components/SupplierReceivingHistory';
import { branchIdOf, useRecordBranch } from '../../features/branches/scope/branch-ui';
import { useLeaveOnBranchChange } from '../../features/branches/scope/useLeaveOnBranchChange';

type Action = { kind: 'archive'|'restore'|'delete' } | { kind: 'removeTransaction'|'restoreTransaction'; transaction: SupplierTransaction } | null;

export const SupplierProfilePage: React.FC = () => {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const routePrefill = (location.state as { prefillTransaction?: SupplierTransactionPrefill } | null)?.prefillTransaction ?? null;
  const { user } = useAuth();
  const canMutate = user?.role === 'ADMIN';
  const supplier = useSupplier(id);
  useRecordBranch(branchIdOf(supplier.data));
  const [tab, setTab] = useState<'overview' | 'bills'>('overview');
  const [page, setPage] = useState(1);
  const [includeRemoved, setIncludeRemoved] = useState(false);
  const transactions = useSupplierTransactions(id, includeRemoved, page);
  const audit = useSupplierAudit(id, canMutate);
  const supplierMutations = useSupplierMutations();
  const transactionMutations = useSupplierTransactionMutations();
  const [editSupplier, setEditSupplier] = useState(false);
  const [transactionForm, setTransactionForm] = useState<{ open: boolean; transaction: SupplierTransaction | null }>({ open: false, transaction: null });
  const [transactionPrefill, setTransactionPrefill] = useState<SupplierTransactionPrefill | null>(routePrefill);
  const [purchaseForm, setPurchaseForm] = useState(false);
  const [action, setAction] = useState<Action>(null);

  useEffect(() => {
    if (!routePrefill || supplier.isLoading) return;
    if (canMutate && supplier.data?.isActive) {
      setTransactionPrefill(routePrefill);
      setTransactionForm({ open: true, transaction: null });
    }
    navigate(location.pathname, { replace: true, state: null });
  }, [canMutate, location.pathname, navigate, routePrefill, supplier.data?.isActive, supplier.isLoading]);

  // Picking another branch in the header goes to that branch's supplier list
  // instead of showing "Supplier not found" for this one.
  const leavingForBranch = useLeaveOnBranchChange('/suppliers');

  if (leavingForBranch) return null;
  if (supplier.isLoading) return <PageState text="Loading supplier..." />;
  if (supplier.isError || !supplier.data) return <PageState error text="Supplier not found" />;
  const item = supplier.data;
  const runAction = async (input: ProtectedActionInput) => {
    if (!action) return;
    if (action.kind === 'archive') await supplierMutations.archive.mutateAsync({ id, input });
    if (action.kind === 'restore') await supplierMutations.restore.mutateAsync({ id, input });
    if (action.kind === 'delete') { await supplierMutations.remove.mutateAsync({ id, input }); navigate('/suppliers'); }
    if (action.kind === 'removeTransaction') await transactionMutations.remove.mutateAsync({ id: action.transaction.id, input });
    if (action.kind === 'restoreTransaction') await transactionMutations.restore.mutateAsync({ id: action.transaction.id, input });
  };

  const overview = <div className="space-y-5">
    <SupplierReceivingHistory supplierId={id} />
    <SupplierStatementPanel supplierId={id} />
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-bold">Bills &amp; payments</h2>
        <p className="mt-0.5 text-xs text-slate-500">Use “New bill” for a supplier bill with its products. Use “Record payment or credit” for a payment, credit, or adjustment on its own.</p>
      </div>
      <TablePanel
        toolbar={<label className="no-print flex items-center justify-end gap-2 text-sm"><input type="checkbox" checked={includeRemoved} onChange={(event) => { setIncludeRemoved(event.target.checked); setPage(1); }} />Show removed</label>}
        footer={transactions.data?.items.length ? <Pagination currentPage={page} totalPages={transactions.data.pagination.totalPages} onPageChange={setPage} /> : undefined}
      >
        {transactions.isLoading ? <PageState text="Loading bills and payments..." /> : transactions.isError ? <PageState error text="Unable to load bills and payments" /> : <SupplierTransactionTable framed={false} items={transactions.data?.items ?? []} canMutate={canMutate} showSupplier={false} emptyState={<PageState text="No bills or payments yet" />} onEdit={(transaction) => setTransactionForm({ open: true, transaction })} onRemove={(transaction) => setAction({ kind: 'removeTransaction', transaction })} onRestore={(transaction) => setAction({ kind: 'restoreTransaction', transaction })} />}
      </TablePanel>
    </section>
    {canMutate && <section className="rounded-lg border bg-white p-4"><h2 className="font-bold">Change history</h2>{audit.isLoading ? <p className="mt-3 text-sm text-slate-500">Loading...</p> : audit.data?.items.length ? <div className="mt-3 divide-y">{audit.data.items.map((entry) => <div key={entry.id} className="py-3 text-sm"><div className="flex justify-between gap-3"><strong>{entry.action}</strong><span className="text-xs text-slate-500">{new Date(entry.changedAt).toLocaleString('en-GB')}</span></div><p className="user-text mt-1 text-slate-600" dir="auto">{entry.reason}</p><p className="text-xs text-slate-500">{entry.changedByName}</p></div>)}</div> : <p className="mt-3 text-sm text-slate-500">No changes recorded</p>}</section>}
  </div>;

  return <div className="space-y-5">
    <DetailHeader
      backTo="/suppliers"
      backLabel="Suppliers"
      title={<bdi>{item.name}</bdi>}
      status={<SupplierStatusBadge active={item.isActive} />}
      subtitle={<><bdi dir="ltr">{item.phone}{item.secondaryPhone ? ` · ${item.secondaryPhone}` : ''}</bdi>{item.companyName && <> · <bdi>{item.companyName}</bdi></>}</>}
      actions={canMutate ? <>
        {item.isActive && <>
          <Button icon={<Plus />} onClick={() => setPurchaseForm(true)}>New bill</Button>
          <Button variant="secondary" icon={<Plus />} onClick={() => setTransactionForm({ open: true, transaction: null })}>Record payment or credit</Button>
        </>}
        <Button variant="secondary" onClick={() => setEditSupplier(true)}>Edit</Button>
        {item.isActive ? <Button variant="secondary" onClick={() => setAction({ kind: 'archive' })}>Archive</Button> : <Button variant="secondary" onClick={() => setAction({ kind: 'restore' })}>Restore</Button>}
        <Button variant="danger" onClick={() => setAction({ kind: 'delete' })}>Remove</Button>
      </> : undefined}
    />
    {item.archivedReason && <p className="user-text rounded-lg bg-amber-50 p-3 text-sm text-amber-800" dir="auto">{item.archivedReason}</p>}
    <FactGroup title="Supplier information" facts={[
      { label: 'Email', value: item.email && <bdi dir="ltr">{item.email}</bdi> },
      { label: 'Company', value: item.companyName && <bdi>{item.companyName}</bdi> },
      { label: 'Notes', value: item.notes && <span className="whitespace-pre-wrap" dir="auto">{item.notes}</span> },
      { label: 'Created', value: `${new Date(item.createdAt).toLocaleString('en-GB')} by ${item.createdBy?.fullName ?? 'Unknown'}` },
    ].map((fact) => ({ ...fact, value: fact.value || '—' }))} />
    {item.summary && <SupplierSummaryCards summary={item.summary} />}
    <Tabs
      label="Supplier sections"
      value={tab}
      onChange={(next) => setTab(next as 'overview' | 'bills')}
      tabs={[
        { id: 'overview', label: 'Overview', content: overview },
        { id: 'bills', label: 'Bills', content: <SupplierBills supplierId={id} /> },
      ]}
    />
    <SupplierFormDialog open={editSupplier} supplier={item} onClose={() => setEditSupplier(false)} />
    <SupplierTransactionFormDialog open={transactionForm.open} supplier={item} transaction={transactionForm.transaction} prefill={transactionForm.transaction ? null : transactionPrefill} onClose={() => { setTransactionForm({ open: false, transaction: null }); setTransactionPrefill(null); }} />
    <SupplierPurchaseFormDialog open={purchaseForm} supplier={item} onClose={() => setPurchaseForm(false)} />
    <SupplierActionDialog transaction={action && 'transaction' in action ? action.transaction : undefined} open={Boolean(action)} title={actionTitle(action)} confirmLabel="Confirm" onClose={() => setAction(null)} onConfirm={runAction} />
  </div>;
};

const PageState: React.FC<{ text: string; error?: boolean }> = ({ text, error }) => <div role={error ? 'alert' : undefined} className={`rounded-lg border p-8 text-center text-sm ${error ? 'border-red-200 bg-red-50 text-red-700' : 'border-slate-200 bg-white text-slate-500'}`}>{text}</div>;
function actionTitle(action: Action) { if (!action) return ''; const labels: Record<NonNullable<Action>['kind'], string> = { archive: 'Archive supplier', restore: 'Restore supplier', delete: 'Remove supplier', removeTransaction: 'Remove entry', restoreTransaction: 'Restore entry' }; return labels[action.kind]; }

import { useLeaveOnBranchChange } from '../../features/branches/scope/useLeaveOnBranchChange';
import { FollowUpSection } from '../../features/collections/FollowUp';
import React, { useContext, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowRightLeft, Copy, Edit2, MessageCircle, Trash2, WalletCards } from 'lucide-react';
import toast from 'react-hot-toast';
import { GuardedModal } from '../../components/ui/GuardedModal';
import { CustomerDeleteModal } from '../../features/customers/components/CustomerDeleteModal';
import { CustomerFormDialog } from '../../features/customers/components/CustomerFormDialog';
import { Badge, Button, DetailHeader, FactGroup, Tabs, formatDisplayDate } from '../../components/ui';
import { useCustomer, useDeleteCustomer, useUpdateCustomer } from '../../features/customers/hooks/useCustomers';
import { CustomerFinancialProfile, FinancialProfileTab } from '../../features/customer-financial/components/CustomerFinancialProfile';
import { CustomerServiceJobsSection } from '../../features/service/components/CustomerServiceJobsSection';
import { CustomerSalesOrdersSection } from '../../features/sales-orders/components/CustomerSalesOrdersSection';
import { businessLabels, englishLabel } from '../../shared/labels/business-labels';
import { useAuth } from '../../hooks/useAuth';
import { canRecordCustomerPayment, isFinancialAdmin } from '../../features/customer-financial/utils/financial-auth';
import { AddFinancialObligationDialog } from '../../features/customer-financial/components/AddFinancialObligationDialog';
import { AddDepositButton } from '../../features/deposits/AddDepositButton';
import { GlobalReceivePaymentDialog } from '../../features/financial-ledger/components/GlobalReceivePaymentDialog';
import { CustomerCommunicationSection } from '../../features/customer-communication/components/CustomerCommunicationSection';
import { BranchBadge, useRecordBranch, RecordBranchLine } from '../../features/branches/scope/branch-ui';
import { BranchScopeContext } from '../../features/branches/scope/BranchScopeProvider';
import { CustomerBranchTransferDialog } from '../../features/customers/components/CustomerBranchTransferDialog';

interface CustomerFormData {
  name: string;
  phone: string;
  address?: string;
  notes?: string;
}

export const CustomerProfilePage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const branchScope = useContext(BranchScopeContext);
  const [financialAction, setFinancialAction] = useState<'add' | 'payment' | null>(null);
  // The header WhatsApp button expands this section preset to a debt reminder;
  // it never opens WhatsApp directly, because that would skip review. The key
  // bumps only when the shortcut opens a collapsed section, so an ordinary
  // collapse/expand keeps whatever the employee was drafting.
  const [isCommunicationOpen, setIsCommunicationOpen] = useState(false);
  const [communicationKey, setCommunicationKey] = useState(0);
  const { user } = useAuth();
  const canMutateFinancial = isFinancialAdmin(user?.role);

  const { data: customer, isLoading, error } = useCustomer(id || '');
  // Deleted, moved to a branch this user is not viewing, or no longer allowed.
  const refused = (error as { response?: { status?: number } } | null)?.response?.status;
  const isGone = refused === 404 || refused === 403;
  useRecordBranch(customer?.branchId);
  const updateCustomer = useUpdateCustomer();
  const deleteCustomer = useDeleteCustomer();
  // Picking another branch in the header goes to that branch's customer list
  // instead of showing "Customer not found" for this one.
  const leavingForBranch = useLeaveOnBranchChange('/customers');

  if (leavingForBranch) return null;

  if (isLoading) {
    return (
      <div className="flex justify-center p-12" aria-live="polite" aria-busy="true">
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-brand-600" />
        <span className="sr-only">Loading customer profile</span>
      </div>
    );
  }

  // A refresh lost to the connection keeps the record on screen, and whatever is being typed over it.
  if (!customer || isGone) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-700" role="alert">
        Customer not found or failed to load.
        <button
          type="button"
          onClick={() => navigate('/customers')}
          className="ml-4 font-medium underline"
        >
          Go back
        </button>
      </div>
    );
  }

  const handleEdit = (formData: CustomerFormData, done: () => void) => {
    updateCustomer.mutate(
      { id: customer.id, data: formData },
      {
        onSuccess: () => setIsEditModalOpen(false),
        onSettled: done,
      }
    );
  };

  const handleDelete = () => {
    deleteCustomer.mutate(customer.id, {
      onSuccess: () => navigate('/customers'),
    });
  };

  const tab = searchParams.get('tab');
  const facts = [
    { label: englishLabel(businessLabels.customer.phone), value: <bdi dir="ltr">{customer.phone}</bdi> },
    { label: englishLabel(businessLabels.customer.address), value: <span dir="auto">{customer.address || '—'}</span> },
    { label: englishLabel(businessLabels.common.created), value: formatDisplayDate(customer.createdAt) },
    { label: englishLabel(businessLabels.common.notes), value: <span className="whitespace-pre-wrap" dir="auto">{customer.notes || '—'}</span> },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:sticky lg:top-4 lg:z-10">
        <DetailHeader
          backTo="/customers"
          backLabel="Customers"
          title={<bdi>{customer.name}</bdi>}
          status={<>
            <Badge tone={customer.isActive ? 'success' : 'neutral'}>{englishLabel(customer.isActive ? businessLabels.customer.active : businessLabels.customer.inactive)}</Badge>
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500" title="Branch this customer belongs to">
              Branch <BranchBadge branchId={customer.branchId} />
            </span>
          </>}
          subtitle={<span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <bdi dir="ltr">{customer.phone}</bdi>
              <button type="button" className="rounded-md bg-brand-50 p-1.5 text-brand-700 transition-colors hover:bg-brand-600 hover:text-white" aria-label={englishLabel(businessLabels.customer.copyPhone)} onClick={() => { void navigator.clipboard?.writeText(customer.phone); toast.success('Phone copied'); }}><Copy aria-hidden="true" className="h-4 w-4" /></button>
              <button
                type="button"
                className="rounded-md bg-brand-50 p-1.5 text-brand-700 transition-colors hover:bg-brand-600 hover:text-white"
                aria-label={englishLabel(businessLabels.communication.whatsAppShortcut)}
                onClick={() => {
                  if (!isCommunicationOpen) setCommunicationKey((key) => key + 1);
                  setIsCommunicationOpen(true);
                  document.getElementById('customer-communication-title')?.scrollIntoView({ block: 'center' });
                }}
              >
                <MessageCircle aria-hidden="true" className="h-4 w-4" />
              </button>
            </span>
            {customer.address && <span className="user-text" dir="auto">{customer.address}</span>}
          </span>}
          actions={<>
            <Button variant="secondary" icon={<Edit2 />} onClick={() => setIsEditModalOpen(true)}>{englishLabel(businessLabels.common.edit)}</Button>
            {user?.role === 'ADMIN' && (branchScope?.branches ?? []).some((branch) => branch.isActive && branch.id !== customer.branchId) && (
              <Button variant="secondary" icon={<ArrowRightLeft />} onClick={() => setIsTransferOpen(true)}>Change branch</Button>
            )}
            <Button variant="danger" icon={<Trash2 />} onClick={() => setIsDeleteModalOpen(true)}>Delete</Button>
          </>}
        />
      </div>

      <section
        aria-labelledby="customer-financial-actions-title"
        className="rounded-2xl border border-brand-200 bg-brand-50/60 p-4 shadow-sm sm:p-5"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-100 text-brand-700">
              <WalletCards className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 id="customer-financial-actions-title" className="font-semibold text-slate-900">
                Account actions</h2>
              <p className="mt-0.5 text-sm text-slate-600">
                Create invoices and payment plans, receive payments, and open the ledger.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {canMutateFinancial && (
              <>
                <button type="button" onClick={() => setFinancialAction('add')} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-brand-700">New invoice</button>
                <button type="button" onClick={() => setFinancialAction('payment')} className="rounded-lg border border-brand-200 bg-white px-4 py-2 text-sm font-semibold text-brand-700 transition-colors hover:border-brand-600 hover:bg-brand-600 hover:text-white">Receive payment</button>
                <button type="button" onClick={() => setFinancialAction('add')} className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-700 transition-colors hover:border-indigo-600 hover:bg-indigo-600 hover:text-white">New payment plan</button>
              </>
            )}
            {canRecordCustomerPayment(user?.role) && <AddDepositButton customer={customer} branchId={customer.branchId} variant="secondary" />}
            <button type="button" onClick={() => setSearchParams({ tab: 'legacy' })} className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-800 transition-colors hover:border-amber-500 hover:bg-amber-500 hover:text-white">{englishLabel(businessLabels.customer.viewLedger)}</button>
          </div>
        </div>
      </section>

      <FollowUpSection customer={customer} limit={20} />

      <CustomerCommunicationSection
        key={communicationKey}
        customer={customer}
        isExpanded={isCommunicationOpen}
        onToggle={() => setIsCommunicationOpen((open) => !open)}
        presetType="DEBT_REMINDER"
      />

      <Tabs
        label="Customer sections"
        value={tab === 'details' ? 'details' : 'account'}
        onChange={(next) => setSearchParams(next === 'details' ? { tab: 'details' } : {})}
        tabs={[
          {
            id: 'account',
            label: 'Account',
            content: <CustomerFinancialProfile
              customerId={customer.id}
              branchId={customer.branchId}
              initialInvoiceId={searchParams.get('invoice') ?? undefined}
              activeTab={(tab as FinancialProfileTab | null) ?? 'overview'}
              onTabChange={(next) => setSearchParams({ tab: next })}
            />,
          },
          { id: 'details', label: 'Details & Notes', content: <FactGroup title={englishLabel(businessLabels.customer.contactDetails)} facts={facts} /> },
        ]}
      />

      <CustomerServiceJobsSection customerId={customer.id} />
      <CustomerSalesOrdersSection customerId={customer.id} />

      <CustomerFormDialog
        isOpen={isEditModalOpen}
        title={englishLabel(businessLabels.customer.edit)}
        discardTitle="Discard your changes?"
        canManageCreditLimit={user?.role === 'ADMIN'}
        initialData={customer}
        isSubmitting={updateCustomer.isPending}
        onClose={() => setIsEditModalOpen(false)}
        onSave={handleEdit}
      />

      <CustomerBranchTransferDialog isOpen={isTransferOpen} onClose={() => setIsTransferOpen(false)} customer={customer} />

      <CustomerDeleteModal
        isOpen={isDeleteModalOpen}
        onClose={() => !deleteCustomer.isPending && setIsDeleteModalOpen(false)}
        onConfirm={handleDelete}
        customerName={customer.name}
        isDeleting={deleteCustomer.isPending}
      />
      <GuardedModal isOpen={financialAction !== null} onClose={() => setFinancialAction(null)} title={financialAction === 'payment' ? englishLabel(businessLabels.customer.recordPayment) : englishLabel(businessLabels.customer.addDebt)} maxWidth="max-w-3xl">
        <RecordBranchLine branchId={customer.branchId} />
        {financialAction === 'add' ? <AddFinancialObligationDialog customer={customer} onSuccess={() => setFinancialAction(null)} /> : financialAction === 'payment' ? <GlobalReceivePaymentDialog initialCustomer={customer} onSuccess={() => setFinancialAction(null)} /> : null}
      </GuardedModal>
    </div>
  );
};

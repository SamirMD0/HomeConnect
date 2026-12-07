import { useLeaveOnBranchChange } from '../../features/branches/scope/useLeaveOnBranchChange';
import { FollowUpSection } from '../../features/collections/FollowUp';
import React, { useContext, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRightLeft, Calendar, Copy, Edit2, MapPin, MessageCircle, Phone, Trash2, User as UserIcon, WalletCards } from 'lucide-react';
import toast from 'react-hot-toast';
import { Modal } from '../../components/ui/Modal';
import { CustomerDeleteModal } from '../../features/customers/components/CustomerDeleteModal';
import { CustomerForm } from '../../features/customers/components/CustomerForm';
import { useCustomer, useDeleteCustomer, useUpdateCustomer } from '../../features/customers/hooks/useCustomers';
import { CustomerFinancialProfile, FinancialProfileTab } from '../../features/customer-financial/components/CustomerFinancialProfile';
import { CustomerServiceJobsSection } from '../../features/service/components/CustomerServiceJobsSection';
import { CustomerSalesOrdersSection } from '../../features/sales-orders/components/CustomerSalesOrdersSection';
import { businessLabels, englishLabel } from '../../shared/labels/business-labels';
import { useAuth } from '../../hooks/useAuth';
import { isFinancialAdmin } from '../../features/customer-financial/utils/financial-auth';
import { AddFinancialObligationDialog } from '../../features/customer-financial/components/AddFinancialObligationDialog';
import { GlobalReceivePaymentDialog } from '../../features/financial-ledger/components/GlobalReceivePaymentDialog';
import { CustomerCommunicationSection } from '../../features/customer-communication/components/CustomerCommunicationSection';
import { BranchBadge, useRecordBranch } from '../../features/branches/scope/branch-ui';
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

  const { data: customer, isLoading, isError } = useCustomer(id || '');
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

  if (isError || !customer) {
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

  const handleEdit = (formData: CustomerFormData) => {
    updateCustomer.mutate(
      { id: customer.id, data: formData },
      {
        onSuccess: () => setIsEditModalOpen(false),
      }
    );
  };

  const handleDelete = () => {
    deleteCustomer.mutate(customer.id, {
      onSuccess: () => navigate('/customers'),
    });
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex items-center space-x-4">
        <button
          type="button"
          onClick={() => navigate('/customers')}
          className="rounded-full bg-slate-100 p-2 text-slate-600 transition-colors hover:bg-brand-100 hover:text-brand-700"
          aria-label="Back to customers"
        >
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <h1 className="text-2xl font-bold text-slate-800">{englishLabel(businessLabels.customer.profile)}</h1>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:sticky lg:top-4 lg:z-10">
        <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="flex items-center gap-5">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-600">
              <UserIcon className="h-8 w-8" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="user-text text-2xl font-bold text-slate-900" dir="auto">{customer.name}</h2>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    customer.isActive
                      ? 'bg-brand-100 text-brand-800'
                      : 'bg-slate-100 text-slate-800'
                  }`}
                >
                  {customer.isActive ? englishLabel(businessLabels.customer.active) : englishLabel(businessLabels.customer.inactive)}
                </span>
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-500" title="Branch this customer belongs to">
                  Branch <BranchBadge branchId={customer.branchId} />
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-500">
                <span className="flex items-center">
                  <Phone className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  {customer.phone}
                  <button type="button" className="ml-2 rounded-md bg-emerald-50 p-1.5 text-emerald-600 transition-colors hover:bg-brand-600 hover:text-white" aria-label={englishLabel(businessLabels.customer.copyPhone)} onClick={() => { void navigator.clipboard?.writeText(customer.phone); toast.success('Phone copied'); }}><Copy className="h-4 w-4" /></button>
                  <button
                    type="button"
                    className="ml-1.5 rounded-md bg-brand-50 p-1.5 text-brand-600 transition-colors hover:bg-brand-600 hover:text-white"
                    aria-label={englishLabel(businessLabels.communication.whatsAppShortcut)}
                    onClick={() => {
                      if (!isCommunicationOpen) setCommunicationKey((key) => key + 1);
                      setIsCommunicationOpen(true);
                      document.getElementById('customer-communication-title')?.scrollIntoView({ block: 'center' });
                    }}
                  >
                    <MessageCircle className="h-4 w-4" />
                  </button>
                </span>
                {customer.address && (
                  <span className="user-text flex items-center" dir="auto">
                    <MapPin className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    {customer.address}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
            <button
              type="button"
              onClick={() => setIsEditModalOpen(true)}
              className="inline-flex flex-1 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 font-medium text-blue-700 transition-colors hover:border-blue-600 hover:bg-blue-600 hover:text-white focus:ring-2 focus:ring-blue-500/20 sm:flex-none"
            >
              <Edit2 className="mr-2 h-4 w-4" aria-hidden="true" />
              {englishLabel(businessLabels.common.edit)}
            </button>
            <button type="button" onClick={() => setSearchParams({ tab: 'details' })} className="rounded-lg border border-violet-200 bg-violet-50 px-4 py-2 text-sm font-medium text-violet-700 transition-colors hover:border-violet-600 hover:bg-violet-600 hover:text-white">Details &amp; Notes</button>
            {user?.role === 'ADMIN' && (branchScope?.branches ?? []).some((branch) => branch.isActive && branch.id !== customer.branchId) && (
              <button
                type="button"
                onClick={() => setIsTransferOpen(true)}
                className="inline-flex flex-1 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                <ArrowRightLeft className="mr-2 h-4 w-4" aria-hidden="true" />
                Change branch</button>
            )}
            <button
              type="button"
              onClick={() => setIsDeleteModalOpen(true)}
              className="inline-flex flex-1 items-center justify-center rounded-lg border border-red-200 bg-red-50 px-4 py-2 font-medium text-red-700 transition-colors hover:border-red-600 hover:bg-red-600 hover:text-white focus:ring-2 focus:ring-red-500/20 sm:flex-none"
            >
              <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
              Delete</button>
          </div>
        </div>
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

      {searchParams.get('tab') === 'details' && <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
          <div>
            <h3 className="mb-4 text-lg font-semibold text-slate-800">{englishLabel(businessLabels.customer.contactDetails)}</h3>
            <dl className="space-y-4">
              <div>
                <dt className="text-sm font-medium text-slate-500">{englishLabel(businessLabels.customer.phone)}</dt>
                <dd className="mt-1 text-sm text-slate-900">{customer.phone}</dd>
              </div>
              <div>
                <dt className="text-sm font-medium text-slate-500">{englishLabel(businessLabels.customer.address)}</dt>
                <dd className="user-text mt-1 text-sm text-slate-900" dir="auto">{customer.address || '—'}</dd>
              </div>
            </dl>
          </div>
          <div>
            <h3 className="mb-4 text-lg font-semibold text-slate-800">{englishLabel(businessLabels.customer.accountInformation)}</h3>
            <dl className="space-y-4">
              <div>
                <dt className="text-sm font-medium text-slate-500">{englishLabel(businessLabels.common.created)}</dt>
                <dd className="mt-1 flex items-center text-sm text-slate-900">
                  <Calendar className="mr-2 h-4 w-4 text-slate-400" aria-hidden="true" />
                  {new Date(customer.createdAt).toLocaleDateString('en-GB')}
                </dd>
              </div>
              <div>
                <dt className="text-sm font-medium text-slate-500">{englishLabel(businessLabels.common.notes)}</dt>
                <dd className="user-text-pre mt-1 text-sm text-slate-900" dir="auto">
                  {customer.notes || '—'}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </div>}

      {searchParams.get('tab') !== 'details' && <CustomerFinancialProfile
        customerId={customer.id}
        initialInvoiceId={searchParams.get('invoice') ?? undefined}
        activeTab={(searchParams.get('tab') as FinancialProfileTab | null) ?? 'overview'}
        onTabChange={(tab) => setSearchParams({ tab })}
      />}

      <CustomerServiceJobsSection customerId={customer.id} />
      <CustomerSalesOrdersSection customerId={customer.id} />

      <Modal isOpen={isEditModalOpen} onClose={() => setIsEditModalOpen(false)} title={englishLabel(businessLabels.customer.edit)}>
        <CustomerForm
          canManageCreditLimit={user?.role === 'ADMIN'}
          initialData={customer}
          onSubmit={handleEdit}
          onCancel={() => setIsEditModalOpen(false)}
          isSubmitting={updateCustomer.isPending}
        />
      </Modal>

      <CustomerBranchTransferDialog isOpen={isTransferOpen} onClose={() => setIsTransferOpen(false)} customer={customer} />

      <CustomerDeleteModal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        onConfirm={handleDelete}
        customerName={customer.name}
        isDeleting={deleteCustomer.isPending}
      />
      <Modal isOpen={financialAction !== null} onClose={() => setFinancialAction(null)} title={financialAction === 'payment' ? englishLabel(businessLabels.customer.recordPayment) : englishLabel(businessLabels.customer.addDebt)} maxWidth="max-w-3xl">
        {financialAction === 'add' ? <AddFinancialObligationDialog customer={customer} onSuccess={() => setFinancialAction(null)} /> : financialAction === 'payment' ? <GlobalReceivePaymentDialog initialCustomer={customer} onSuccess={() => setFinancialAction(null)} /> : null}
      </Modal>
    </div>
  );
};

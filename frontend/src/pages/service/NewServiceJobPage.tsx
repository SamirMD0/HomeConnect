import React, { FormEvent, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Card } from '../../components/ui/Card';
import { DetailHeader } from '../../components/ui/Detail';
import { FormField } from '../../components/ui/FormField';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Textarea } from '../../components/ui/Textarea';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { branchIdOf, useCreateGuard, useRecordBranch } from '../../features/branches/scope/branch-ui';
import { CustomerPicker } from '../../features/customers/components/CustomerPicker';
import type { Customer } from '../../features/customers/api/customers.api';
import { useCustomer } from '../../features/customers/hooks/useCustomers';
import { createClientIdempotencyKey } from '../../features/customer-financial/utils/idempotency-key';
import { formatBusinessDate, formatMoney } from '../../features/customer-financial/utils/financial-format';
import { ProductPicker, type ProductSelection } from '../../features/products/components/ProductPicker';
import { useProduct } from '../../features/products/hooks/useProducts';
import { useCreateServiceJob } from '../../features/service/hooks/useServiceJobs';
import type { CreateServiceJobInput, ServiceJob, ServiceRequestType, WarrantyStatus } from '../../features/service/types/service.types';
import { REQUEST_TYPE_LABELS, WARRANTY_LABELS } from '../../features/service/utils/service-labels';
import { FIELD_LABELS, MONEY, quantityProblem, refusalOrError, sameMoney, todayIso } from '../../features/service/utils/service-text';
import { answerLost, FormActions, FormLayout, ReadProblem, SaveError, Summary } from '../../features/treasury/extras-page';
import { LeaveDialog } from '../../features/pricing-card/components/config-parts';
import { businessLabels, englishLabel } from '../../shared/labels/business-labels';

const emptyProduct: ProductSelection = { productId: null, manualProductName: '', manualProductModel: '', manualProductBrand: '', manualProductNotes: '' };
const emptyForm = () => ({
  requestType: 'WORKSHOP_DROP_OFF' as ServiceRequestType, issueDescription: '', requestedPartName: '',
  warrantyStatus: 'UNKNOWN' as WarrantyStatus, estimatedPrice: '', serviceCreatedDate: todayIso(), homeVisitScheduledDate: '', notes: '',
  quantity: '1', serialNumber: '', accessoriesReceived: '', warrantyProvider: '', warrantyExpiresAt: '',
});

/** An earlier try that was answered too late: the server hands back that job, which may differ from the form now. */
const differences = (job: ServiceJob, input: CreateServiceJobInput) => {
  const fields = Object.keys(input) as (keyof CreateServiceJobInput)[];
  const plain = (field: string, value: unknown) => (field === 'estimatedPrice' ? sameMoney(String(value ?? '')) : String(value ?? '').trim());
  return [...new Set(fields.filter((field) => plain(field, job[field]) !== plain(field, input[field])).map((field) => FIELD_LABELS[field] ?? field))].join(', ');
};

/** A new repair as a full page: `/service/new`, with `?customerId=` from a customer's page. */
export const NewServiceJobPage: React.FC = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '';
  const customerId = params.get('customerId') ?? '';
  const back = customerId ? { to: `/customers/${customerId}`, label: 'Back to customer' } : { to: `/service${from}`, label: 'Back to repairs' };
  const given = useCustomer(customerId);
  // A repair opened from a customer is saved in that customer's branch.
  useRecordBranch(branchIdOf(given.data));
  const guard = useCreateGuard();
  const create = useCreateServiceJob();
  const once = useSingleSubmit();
  // One key for this form: pressing Create again after a lost answer cannot make a second job.
  const [key] = useState(() => createClientIdempotencyKey('pc-repair'));
  const [unanswered, setUnanswered] = useState(false);

  const [picked, setPicked] = useState<Customer | null>(null);
  const [product, setProduct] = useState<ProductSelection>(emptyProduct);
  const [form, setForm] = useState(emptyForm);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const update = (field: keyof ReturnType<typeof emptyForm>, value: string) => setForm((current) => ({ ...current, [field]: value }));

  const customer = customerId ? given.data ?? null : picked;
  const chosenProduct = useProduct(product.productId ?? '');
  const productName = product.productId ? chosenProduct.data?.name ?? 'Chosen product' : product.manualProductName.trim();
  const dirty = !done && Boolean(
    picked || product.productId || product.manualProductName || product.manualProductModel || product.manualProductBrand || product.manualProductNotes
    || form.issueDescription || form.requestedPartName || form.estimatedPrice || form.notes || form.homeVisitScheduledDate
    || form.quantity !== '1' || form.serialNumber || form.accessoriesReceived || form.warrantyProvider || form.warrantyExpiresAt
    || form.requestType !== 'WORKSHOP_DROP_OFF' || form.warrantyStatus !== 'UNKNOWN' || form.serviceCreatedDate !== todayIso(),
  );
  const leave = useLeaveWarning(dirty, () => { setPicked(null); setProduct(emptyProduct); setForm(emptyForm()); setTried(false); }, true);

  const issue = form.issueDescription.trim();
  const problems = {
    customer: customer ? '' : 'Choose a customer',
    product: product.productId || product.manualProductName.trim() ? '' : 'Choose a product or enter its name',
    quantity: quantityProblem(form.quantity),
    issue: issue.length < 3 ? 'Describe the problem (at least 3 letters)' : issue.length > 2000 ? 'Keep the problem under 2000 letters' : '',
    part: form.requestType === 'PART_REPLACEMENT' && !form.requestedPartName.trim() ? 'Enter the part that is needed' : '',
    price: form.estimatedPrice.trim() && !MONEY.test(form.estimatedPrice.trim()) ? 'Enter an amount such as 25 or 25.50' : '',
    date: !form.serviceCreatedDate ? 'Choose the date received' : form.serviceCreatedDate > todayIso() ? 'The date cannot be in the future' : '',
  };
  const said = (name: keyof typeof problems) => (tried ? problems[name] : '') || null;

  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    const input: CreateServiceJobInput = {
      customerId: customer!.id, ...product, requestType: form.requestType, issueDescription: form.issueDescription,
      requestedPartName: form.requestedPartName || null, warrantyStatus: form.warrantyStatus, estimatedPrice: form.estimatedPrice.trim() || null,
      serviceCreatedDate: form.serviceCreatedDate, homeVisitScheduledDate: form.requestType === 'ON_CALL' ? form.homeVisitScheduledDate || null : null,
      notes: form.notes || null, quantity: Number(form.quantity), serialNumber: form.serialNumber || null, accessoriesReceived: form.accessoriesReceived || null,
      warrantyProvider: form.warrantyStatus === 'UNDER_WARRANTY' ? form.warrantyProvider || null : null,
      warrantyExpiresAt: form.warrantyStatus === 'UNDER_WARRANTY' ? form.warrantyExpiresAt || null : null,
    };
    setSaving(true); setError(null);
    try {
      const job = await create.mutateAsync({ ...input, idempotencyKey: key });
      setDone(true);
      const notSaved = unanswered ? differences(job, input) : '';
      if (notSaved) toast.error(`${job.jobNumber} was already saved from your first try.`);
      else toast.success(`Service job ${job.jobNumber} created`);
      navigate(`/service/${job.id}`, { replace: true, state: { from, ...(notSaved ? { notSaved } : {}) } });
    } catch (failure) {
      if (answerLost(failure)) setUnanswered(true);
      setError(refusalOrError(failure));
    } finally { setSaving(false); }
  });

  const header = <DetailHeader backTo={back.to} backLabel={back.label} title={englishLabel(businessLabels.service.newJob)} />;
  if (customerId && given.isLoading) return <div className="space-y-4">{header}<p role="status" className="p-8 text-center text-sm text-slate-500">Loading customer...</p></div>;
  if (customerId && !given.data) return <div className="space-y-4">{header}<ReadProblem englishOnly error={given.error} retry={() => void given.refetch()} back={back} goneText="This customer was not found" /></div>;
  if (!customerId && guard.blocked) return <div className="space-y-4">{header}<Card role="alert">{guard.reason}</Card></div>;

  return (
    <div className="space-y-4">
      {header}
      <form onSubmit={submit} noValidate>
        <FormLayout summary={(
          <>
            <Summary title="Summary" rows={[
              ['Customer', customer?.name],
              ['Product', productName || null],
              ['Quantity', problems.quantity ? null : String(Number(form.quantity))],
              ['Service type', REQUEST_TYPE_LABELS[form.requestType]],
              ['Warranty', WARRANTY_LABELS[form.warrantyStatus]],
              ...(form.serialNumber.trim() ? [['Serial number', form.serialNumber.trim()] as [string, React.ReactNode]] : []),
              ...(form.accessoriesReceived.trim() ? [['Accessories', form.accessoriesReceived.trim()] as [string, React.ReactNode]] : []),
              ['Problem', issue ? (issue.length > 80 ? `${issue.slice(0, 80)}…` : issue) : null],
              ['Received', form.serviceCreatedDate ? formatBusinessDate(form.serviceCreatedDate) : null],
              ['Estimate', MONEY.test(form.estimatedPrice.trim()) ? formatMoney(form.estimatedPrice.trim()) : null],
            ]} />
            <p className="text-xs text-slate-500">The repair number is given when you save.</p>
            <SaveError error={error} failed="The repair was not created" lostText="No answer from the server. Check the repair list; pressing Create again here will not create it twice." lostTitle="It may have been saved" check={{ to: `/service${from}`, label: 'Check the repair list' }} />
            {tried && Object.values(problems).some(Boolean) && <p role="alert" className="text-sm font-semibold text-red-700">Check the marked fields.</p>}
            <FormActions to={back.to} saving={saving} disabled={false} label="Create Service Job" cancelLabel="Cancel" />
          </>
        )}>
          <Card dense className="space-y-4">
            <CustomerPicker selectedCustomer={customer} onSelect={setPicked} locked={Boolean(customerId)} />
            {said('customer') && <p role="alert" className="text-sm font-semibold text-red-700">{said('customer')}</p>}
            {/* The shared picker's two columns cut their hints in a narrow window. */}
            <div className="max-xl:[&_.grid]:grid-cols-1"><ProductPicker value={product} onChange={setProduct} /></div>
            {said('product') && <p role="alert" className="text-sm font-semibold text-red-700">{said('product')}</p>}
          </Card>
          <Card dense>
            <div className="grid gap-4 xl:grid-cols-2">
              <FormField label={englishLabel(businessLabels.service.requestType)}>
                {(field) => <Select {...field} value={form.requestType} onChange={(event) => update('requestType', event.target.value)}>
                  {Object.entries(REQUEST_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>}
              </FormField>
              <FormField label={englishLabel(businessLabels.service.warranty)}>
                {(field) => <Select {...field} value={form.warrantyStatus} onChange={(event) => update('warrantyStatus', event.target.value)}>
                  {Object.entries(WARRANTY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>}
              </FormField>
              {form.warrantyStatus === 'UNDER_WARRANTY' && (
                <>
                  <FormField label="Warranty provider (optional)">
                    {(field) => <Input {...field} userText dir="auto" maxLength={200} value={form.warrantyProvider} onChange={(event) => update('warrantyProvider', event.target.value)} />}
                  </FormField>
                  <FormField label="Warranty expiry (optional)">
                    {(field) => <Input {...field} type="date" value={form.warrantyExpiresAt} onChange={(event) => update('warrantyExpiresAt', event.target.value)} />}
                  </FormField>
                </>
              )}
              <FormField label={englishLabel(businessLabels.service.issueDescription)} required wide error={said('issue')}>
                {(field) => <Textarea {...field} dir="auto" value={form.issueDescription} onChange={(event) => update('issueDescription', event.target.value)} />}
              </FormField>
              {form.requestType === 'PART_REPLACEMENT' && (
                <FormField label={englishLabel(businessLabels.service.requestedPart)} required error={said('part')}>
                  {(field) => <Input {...field} userText dir="auto" maxLength={200} value={form.requestedPartName} onChange={(event) => update('requestedPartName', event.target.value)} />}
                </FormField>
              )}
              <FormField label="Quantity" required error={said('quantity')}>
                {(field) => <Input {...field} type="number" inputMode="numeric" min={1} max={999} step={1} value={form.quantity} onChange={(event) => update('quantity', event.target.value)} />}
              </FormField>
              <FormField label="Serial number (optional)" hint={Number(form.quantity) > 1 ? 'More than one unit? Write their serial numbers with a comma between them.' : undefined}>
                {(field) => <Input {...field} dir="auto" maxLength={120} value={form.serialNumber} onChange={(event) => update('serialNumber', event.target.value)} />}
              </FormField>
              <FormField label="Accessories received (optional)">
                {(field) => <Input {...field} userText dir="auto" maxLength={1000} placeholder="Charger, box, remote" value={form.accessoriesReceived} onChange={(event) => update('accessoriesReceived', event.target.value)} />}
              </FormField>
              <FormField label="Date received" error={said('date')}>
                {(field) => <Input {...field} type="date" max={todayIso()} value={form.serviceCreatedDate} onChange={(event) => update('serviceCreatedDate', event.target.value)} />}
              </FormField>
              {form.requestType === 'ON_CALL' && (
                <FormField label="Home visit date">
                  {(field) => <Input {...field} type="date" value={form.homeVisitScheduledDate} onChange={(event) => update('homeVisitScheduledDate', event.target.value)} />}
                </FormField>
              )}
              <FormField label="Estimated price" error={said('price')}>
                {(field) => <Input {...field} inputMode="decimal" placeholder="0.00" value={form.estimatedPrice} onChange={(event) => update('estimatedPrice', event.target.value)} />}
              </FormField>
              <FormField label="Note (optional)" wide>
                {(field) => <Textarea {...field} dir="auto" maxLength={2000} value={form.notes} onChange={(event) => update('notes', event.target.value)} />}
              </FormField>
            </div>
          </Card>
        </FormLayout>
      </form>
      <LeaveDialog leave={leave} />
    </div>
  );
};

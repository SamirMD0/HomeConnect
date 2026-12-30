import { FormEvent, useState } from 'react';
import toast from 'react-hot-toast';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { FormField } from '../../../components/ui/FormField';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Textarea } from '../../../components/ui/Textarea';
import { useSingleSubmit } from '../../../components/ui/useSingleSubmit';
import { answerLost, SaveError } from '../../treasury/extras-page';
import { formatBusinessDate } from '../../customer-financial/utils/financial-format';
import { useCancelServiceJob, useChangeServiceStatus, useReopenServiceJob, useServiceJob } from '../hooks/useServiceJobs';
import type { ServiceJob, ServiceJobStatus } from '../types/service.types';
import { STATUS_LABELS } from '../utils/service-labels';
import { FINAL_SERVICE_STATUSES, statusMoveOptions } from '../utils/service-status';
import { refusalOrError, todayIso } from '../utils/service-text';

const ALL = Object.keys(STATUS_LABELS) as ServiceJobStatus[];
const OPEN_ONES = ALL.filter((status) => !FINAL_SERVICE_STATUSES.includes(status));
const LOST = 'No answer from the server. Press the button again: the job is read first, so it cannot be done twice.';
const UNREAD = 'Could not check the job for newer changes, so nothing was sent. Check the connection and try again.';

const DATE_FIELD_LABELS = {
  sentToCompanyDate: 'Date sent to service centre',
  receivedFromCompanyDate: 'Date back from service centre',
  returnedToCustomerDate: 'Date returned to customer',
} as const;
type DateField = keyof typeof DATE_FIELD_LABELS;

function dateFieldFor(from: ServiceJobStatus, to: ServiceJobStatus): DateField | null {
  if (to === 'SENT_TO_COMPANY') return 'sentToCompanyDate';
  if (to === 'DELIVERED_TO_CUSTOMER' || to === 'PRODUCT_EXCHANGE') return 'returnedToCustomerDate';
  return from === 'SENT_TO_COMPANY' && (to === 'READY_FOR_PICKUP' || to === 'IN_WORKSHOP_REPAIR') ? 'receivedFromCompanyDate' : null;
}

/** The server's date rules, said beside the field before anything is sent. */
function dateProblem(job: ServiceJob, field: DateField, date: string): string {
  if (!date) return 'Choose the date';
  if (date > todayIso()) return 'The date cannot be in the future';
  const before = [job.serviceCreatedDate, job.sentToCompanyDate, job.receivedFromCompanyDate];
  const earliest = before.slice(0, { sentToCompanyDate: 1, receivedFromCompanyDate: 2, returnedToCustomerDate: 3 }[field])
    .filter((value): value is string => Boolean(value)).sort().pop();
  return earliest && date < earliest ? `The date cannot be before ${formatBusinessDate(earliest)}` : '';
}

/** Reads the job again just before a save, so a change made meanwhile is seen first. */
function useFreshJob(id: string) {
  const query = useServiceJob(id);
  return async () => {
    const result = await query.refetch();
    return result.isError ? null : result.data ?? null;
  };
}

export function StatusWindow({ job, isAdmin, onClose }: { job: ServiceJob; isAdmin: boolean; onClose: () => void }) {
  const mutation = useChangeServiceStatus(job.id);
  const fresh = useFreshJob(job.id);
  const once = useSingleSubmit();
  // What the person saw when they chose; a different status now means somebody else moved the job.
  const [seen, setSeen] = useState(job.status);
  const options = statusMoveOptions(seen, isAdmin, ALL);
  const suggested = options.find((value) => ALL.indexOf(value) > ALL.indexOf(seen)) ?? options[0];
  const [chosen, setChosen] = useState<ServiceJobStatus | undefined>(undefined);
  const status = chosen && options.includes(chosen) ? chosen : suggested;
  const [date, setDate] = useState(todayIso());
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const dateField = status ? dateFieldFor(seen, status) : null;
  const problem = dateField ? dateProblem(job, dateField, date) : '';

  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    if (!status || problem) return;
    setBusy(true); setError(null); setChanged(false);
    try {
      const now = await fresh();
      if (!now) { setError(UNREAD); return; }
      if (now.status === status) { toast.success(`The job is ${STATUS_LABELS[status]}`); onClose(); return; }
      if (now.status !== seen) { setSeen(now.status); setChanged(true); return; }
      await mutation.mutateAsync({ status, ...(dateField ? { [dateField]: date } : {}) });
      toast.success('Status updated');
      onClose();
    } catch (failure) {
      setError(refusalOrError(failure));
      // A refusal may mean the job moved: show where it is now.
      if (!answerLost(failure)) void fresh();
    } finally { setBusy(false); }
  });

  return (
    <Modal isOpen onClose={onClose} title="Update status" size="lg">
      <form onSubmit={submit} noValidate className="space-y-4">
        <SaveError error={error} failed="The status was not changed" lostTitle="The status may have changed" lostText={LOST} />
        {changed && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Someone else changed this job. It is now {STATUS_LABELS[seen]}. Check the choice, then save again.</p>}
        <p className="text-sm text-slate-600">Now: <span className="font-semibold text-slate-900">{STATUS_LABELS[seen]}</span></p>
        {!status ? <p role="status" className="text-sm text-slate-600">There is no further status you can set on this job.</p> : (
          <>
            <FormField label="Move to">
              {(field) => <Select {...field} value={status} onChange={(event) => setChosen(event.target.value as ServiceJobStatus)}>
                {options.map((value) => <option key={value} value={value}>{STATUS_LABELS[value]}</option>)}
              </Select>}
            </FormField>
            {dateField && (
              <FormField label={DATE_FIELD_LABELS[dateField]} error={problem || null}>
                {(field) => <Input {...field} type="date" value={date} onChange={(event) => setDate(event.target.value)} />}
              </FormField>
            )}
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button type="submit" isLoading={busy} disabled={!status || Boolean(problem)}>Update status</Button>
        </div>
      </form>
    </Modal>
  );
}

export function TerminalWindow({ job, mode, onClose }: { job: ServiceJob; mode: 'cancel' | 'reopen'; onClose: () => void }) {
  const cancel = useCancelServiceJob(job.id);
  const reopen = useReopenServiceJob(job.id);
  const fresh = useFreshJob(job.id);
  const once = useSingleSubmit();
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<ServiceJobStatus>('RECEIVED');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const cancelling = mode === 'cancel';

  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(null);
    try {
      const now = await fresh();
      if (!now) { setError(UNREAD); return; }
      if (FINAL_SERVICE_STATUSES.includes(now.status) === cancelling) {
        setError(`Someone else changed this job. It is now ${STATUS_LABELS[now.status]}, so it was not ${cancelling ? 'cancelled' : 'reopened'} again.`);
        return;
      }
      const trimmed = note.trim() || undefined;
      if (cancelling) await cancel.mutateAsync({ reason: trimmed });
      else await reopen.mutateAsync({ status, reason: trimmed });
      toast.success(cancelling ? 'Service job cancelled' : 'Service job reopened');
      onClose();
    } catch (failure) {
      setError(refusalOrError(failure));
    } finally { setBusy(false); }
  });

  return (
    <Modal isOpen onClose={onClose} title={cancelling ? 'Cancel service job' : 'Reopen service job'} size="lg">
      <form onSubmit={submit} className="space-y-4">
        <SaveError error={error} failed={cancelling ? 'The job was not cancelled' : 'The job was not reopened'} lostTitle="It may have been done" lostText={LOST} />
        {!cancelling && (
          <FormField label="Reopen as">
            {(field) => <Select {...field} value={status} onChange={(event) => setStatus(event.target.value as ServiceJobStatus)}>
              {OPEN_ONES.map((value) => <option key={value} value={value}>{STATUS_LABELS[value]}</option>)}
            </Select>}
          </FormField>
        )}
        <FormField label="Note (optional)">
          {(field) => <Textarea {...field} maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} />}
        </FormField>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button type="submit" variant={cancelling ? 'danger' : 'primary'} isLoading={busy}>{cancelling ? 'Cancel service job' : 'Reopen service job'}</Button>
        </div>
      </form>
    </Modal>
  );
}

import { FormEvent, useState } from 'react';
import toast from 'react-hot-toast';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { FormField } from '../../../components/ui/FormField';
import { Select } from '../../../components/ui/Select';
import { Textarea } from '../../../components/ui/Textarea';
import { useSingleSubmit } from '../../../components/ui/useSingleSubmit';
import { SaveError } from '../../treasury/extras-page';
import { useCancelServiceJob, useReopenServiceJob, useServiceJob } from '../hooks/useServiceJobs';
import type { ServiceJob, ServiceJobStatus } from '../types/service.types';
import { STATUS_LABELS } from '../utils/service-labels';
import { FINAL_SERVICE_STATUSES } from '../utils/service-status';
import { refusalOrError } from '../utils/service-text';

const ALL = Object.keys(STATUS_LABELS) as ServiceJobStatus[];
const OPEN_ONES = ALL.filter((status) => !FINAL_SERVICE_STATUSES.includes(status));
const LOST = 'No answer from the server. Press the button again: the job is read first, so it cannot be done twice.';
const UNREAD = 'Could not check the job for newer changes, so nothing was sent. Check the connection and try again.';

/** Reads the job again just before a save, so a change made meanwhile is seen first. */
function useFreshJob(id: string) {
  const query = useServiceJob(id);
  return async () => {
    const result = await query.refetch();
    return result.isError ? null : result.data ?? null;
  };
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

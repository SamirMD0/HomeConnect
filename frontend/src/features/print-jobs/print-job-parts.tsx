import { useState } from 'react';
import toast from 'react-hot-toast';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { SaveError } from '../treasury/extras-page';
import { printJobUrl, type PrintJob, type PrintJobStatus } from './print-jobs.api';
import { usePrintJobActions } from './usePrintJobs';

export const KIND = { PRICING_CARD: 'Price cards / بطاقات الأسعار', LABEL: 'Labels / ملصقات' } as const;
export const when = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
export const countText = (job: Pick<PrintJob, 'items' | 'copies'>) => `${job.items.length} product${job.items.length === 1 ? '' : 's'} × ${job.copies}`;

const STATUS = {
  WAITING: ['warning', 'Waiting / بالانتظار'], PRINTED: ['success', 'Printed / مطبوع'], DISMISSED: ['neutral', 'Dismissed / مرفوض'],
} as const;
export const StatusBadge = ({ status }: { status: PrintJobStatus }) => <Badge tone={STATUS[status][0]}>{STATUS[status][1]}</Badge>;

/** The same products, copies and template again, without touching the request. */
export const reprintUrl = (job: PrintJob) => {
  const [path, query] = printJobUrl(job).split('?');
  const params = new URLSearchParams(query);
  params.delete('printJob');
  return `${path}?${params.toString()}`;
};

/** A yes/no confirmation with an optional note. */
export function DismissRequest({ job, onClose }: { job: PrintJob; onClose: () => void }) {
  const actions = usePrintJobActions();
  const single = useSingleSubmit();
  const [note, setNote] = useState('');
  const [error, setError] = useState<unknown>(null);
  const dismiss = single(async () => {
    setError(null);
    try {
      const result = await actions.dismiss.mutateAsync({ id: job.id, reason: note.trim() || undefined });
      // Someone else printed it between reading and saving.
      if (result.status === 'PRINTED') toast.error(`Already printed${result.printedBy ? ` by ${result.printedBy.fullName}` : ''} / مطبوع مسبقًا`);
      else toast.success('Request dismissed / تم رفض الطلب');
      onClose();
    } catch (failure) { setError(failure); }
  });
  return (
    <Modal isOpen onClose={onClose} title="Dismiss this request? / رفض هذا الطلب؟" size="lg">
      <div className="space-y-3">
        <p className="text-sm text-slate-600">Nothing will be printed, and {job.requestedBy.fullName} is told. / لن يُطبع شيء.</p>
        <label className="block text-sm">Note (optional) / ملاحظة (اختياري)
          <input value={note} maxLength={500} dir="auto" onChange={(event) => setNote(event.target.value)} className="control" />
        </label>
        <SaveError error={error} failed="Could not dismiss the request / تعذّر رفض الطلب"
          lostTitle="It may have been dismissed / ربما تم الرفض"
          lostText="No answer from the server. Pressing Dismiss again is safe. / لم يصل رد من الخادم، إعادة المحاولة آمنة." />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel / إلغاء</Button>
          <Button variant="danger" isLoading={actions.dismiss.isPending} onClick={() => { void dismiss(); }}>Dismiss / رفض</Button>
        </div>
      </div>
    </Modal>
  );
}

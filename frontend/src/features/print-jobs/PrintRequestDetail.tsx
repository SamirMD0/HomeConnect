import { useState } from 'react';
import { ArrowLeft, Printer, X } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { PageHeader } from '../../components/ui/PageHeader';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { Table, type Column } from '../../components/ui/Table';
import { titleColumn } from '../../components/ui/title-column';
import { ReadProblem, useBackTo } from '../treasury/extras-page';
import { countText, DismissRequest, KIND, reprintUrl, StatusBadge, when } from './print-job-parts';
import { printJobUrl, type PrintJob } from './print-jobs.api';
import { usePrintJob } from './usePrintJobs';

type Item = PrintJob['items'][number];
const columns: Column<Item>[] = [
  titleColumn<Item>({ header: 'Product / المنتج', text: (item) => item.name, name: (item) => <span className="user-text font-semibold text-slate-900" dir="auto">{item.name}</span>, note: (item) => item.model && <span className="block text-slate-500">{item.model}</span> }),
  { header: 'SKU', accessor: 'sku', code: true },
  { header: 'Barcode / الباركود', accessor: (item) => item.barcode ?? '—', code: true },
];

/** One phone print request: what was asked for, what happened to it, and Print or Dismiss. */
export function PrintRequestDetail() {
  const { jobId = '' } = useParams();
  const job = usePrintJob(jobId);
  const navigate = useNavigate();
  const back = useBackTo('/print-requests');
  const [dismissing, setDismissing] = useState(false);
  const data = job.data;
  const done = data?.status === 'PRINTED' ? { label: 'Printed / طُبع', at: data.printedAt, by: data.printedBy?.fullName }
    : data?.status === 'DISMISSED' ? { label: 'Dismissed / رُفض', at: data.dismissedAt, by: data.dismissedBy?.fullName } : null;
  const facts: [string, React.ReactNode][] = data ? [
    ['Status / الحالة', <StatusBadge key="status" status={data.status} />],
    ['Type / النوع', KIND[data.kind]],
    ['Quantity / الكمية', countText(data)],
    ['Asked by / طلبها', data.requestedBy.fullName],
    ['Branch / الفرع', data.branch.name],
    ['Asked on / التاريخ', when(data.createdAt)],
    ...(data.template ? [['Card design / القالب', data.template.name] as [string, React.ReactNode]] : []),
    ...(data.note ? [['Note / ملاحظة', data.note] as [string, React.ReactNode]] : []),
    ...(done ? [[done.label, `${done.at ? when(done.at) : ''}${done.by ? ` · ${done.by}` : ''}`] as [string, React.ReactNode]] : []),
    ...(data.dismissReason ? [['Why / السبب', data.dismissReason] as [string, React.ReactNode]] : []),
  ] : [];

  return <div className="space-y-4">
    <PageHeader
      title="Print request / طلب طباعة"
      actions={<>
        <Button variant="secondary" icon={<ArrowLeft />} onClick={() => navigate(back.to)}>Back / رجوع</Button>
        {data?.status === 'WAITING' && <>
          <Button variant="secondary" icon={<X />} onClick={() => setDismissing(true)}>Dismiss / رفض</Button>
          <Button icon={<Printer />} onClick={() => navigate(printJobUrl(data), { state: back.state })}>Print / طباعة</Button>
        </>}
        {data?.status === 'PRINTED' && <Button variant="secondary" icon={<Printer />} onClick={() => navigate(reprintUrl(data))}>Open to print again / فتح للطباعة مجدداً</Button>}
      </>}
    />
    {job.isLoading && <p role="status" className="p-6 text-center text-slate-500">Loading… / جارٍ التحميل…</p>}
    {job.isError && (data
      ? <RefreshFailed onRetry={() => { void job.refetch(); }} />
      : <ReadProblem error={job.error} retry={() => { void job.refetch(); }} back={{ to: back.to, label: 'Back to print requests / العودة إلى الطلبات' }} goneText="This print request was not found in this branch / الطلب غير موجود في هذا الفرع" />)}
    {data && <>
      <Card dense>
        <dl className="grid gap-3 text-sm [grid-template-columns:repeat(auto-fill,minmax(14rem,1fr))]">
          {facts.map(([label, value]) => <div key={label}><dt className="text-slate-500">{label}</dt><dd className="user-text font-semibold text-slate-900" dir="auto">{value}</dd></div>)}
        </dl>
      </Card>
      <Table data={data.items} columns={columns} keyExtractor={(item) => item.productId} />
      {dismissing && data.status === 'WAITING' && <DismissRequest job={data} onClose={() => setDismissing(false)} />}
    </>}
  </div>;
}

import { PhonePrintRequestsInbox } from '../../features/print-jobs/PhonePrintRequestsInbox';

export function PhonePrintRequestsPage() {
  return <div className="space-y-5">
    <div>
      <h1 className="text-2xl font-bold text-slate-900">Phone print requests / طلبات الطباعة من الهاتف</h1>
      <p className="text-sm text-slate-600">Cards and labels staff asked for from their phones. Nothing prints until you press Print. / لا شيء يُطبع حتى تضغط طباعة.</p>
    </div>
    <PhonePrintRequestsInbox />
  </div>;
}

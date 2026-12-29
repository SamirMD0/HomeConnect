import { PageHeader } from '../../components/ui/PageHeader';
import { PhonePrintRequestsInbox } from '../../features/print-jobs/PhonePrintRequestsInbox';

export function PhonePrintRequestsPage() {
  return <div className="space-y-4">
    <PageHeader title="Phone print requests / طلبات الطباعة من الهاتف"
      description="Cards and labels staff asked for from their phones. Nothing prints until you press Print. / لا شيء يُطبع حتى تضغط طباعة." />
    <PhonePrintRequestsInbox />
  </div>;
}

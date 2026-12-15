import { useRouter } from 'expo-router';
import { RotateCcw, ShieldCheck } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { EntityRow, RowGroup, displayDate } from '../kit';
import { filterCounts, returnList, approvalsBadge, type ListItem } from './return-model';
import { useReturns } from './useReturns';

type Currency = 'USD' | 'LBP';
export const returnMoney = (amount: string, currency: string) => formatMoney(amount, currency as Currency);

export function ReturnRow({ item, onPress }: { item: ListItem; onPress: () => void }) {
  return (
    <EntityRow
      testID={`return-${item.key}`}
      icon={RotateCcw}
      name={item.customerName}
      meta={[item.meta, displayDate(item.at)].join(' · ')}
      amount={returnMoney(item.amount, item.currency)}
      pill={{ label: item.label, tone: item.tone }}
      onPress={onPress}
    />
  );
}

/** Home entry: the branch's returns, with how many wait for an admin, from the phone's copy. */
export function ReturnsTile() {
  const router = useRouter();
  const returns = useReturns();
  if (!returns.enabled) return null;
  const data = returns.data;
  const waiting = data ? filterCounts(returnList(data.returns, data.requests)).waiting : 0;
  return (
    <RowGroup>
      <EntityRow testID="home-returns" icon={RotateCcw} name="Returns"
        meta={data ? (waiting ? `${waiting} waiting for an admin` : 'Nothing waiting') : 'Waiting for the shop PC'}
        onPress={() => router.push('/(tabs)/home/returns')} />
    </RowGroup>
  );
}

/** Admin home tile: late returns, returns to review and handovers waiting, as one number. */
export function ApprovalsTile() {
  const router = useRouter();
  const returns = useReturns();
  if (!returns.enabled || !returns.data?.approver) return null;
  const { inbox, handovers } = returns.data;
  const total = approvalsBadge(inbox, handovers.list.length);
  return (
    <RowGroup>
      <EntityRow testID="home-approvals" icon={ShieldCheck} name="Approvals"
        meta={total ? [inbox.pending.length ? `${inbox.pending.length} late returns` : null, inbox.review.length ? `${inbox.review.length} to review` : null,
          handovers.list.length ? `${handovers.list.length} handovers` : null].filter(Boolean).join(' · ') : 'Nothing waiting'}
        pill={total ? { label: String(total), tone: 'warning' } : undefined}
        onPress={() => router.push('/(tabs)/home/approvals')} />
    </RowGroup>
  );
}

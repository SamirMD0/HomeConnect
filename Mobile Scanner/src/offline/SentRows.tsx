import { useRouter } from 'expo-router';
import { Send } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { EntityRow, RowGroup, type KitTone } from '../kit';
import { useSession } from '../session/SessionProvider';
import type { OutboxRow } from './outbox';
import { sentItems, type SentState } from './sent-items';
import { useOutbox } from './useOutbox';

const TONE: Record<SentState, KitTone> = { sent: 'brand', received: 'success', failed: 'danger' };

/** This phone's sent payments for one customer or supplier, shown before the PC's figures catch up. */
export function SentRows({
  type,
  match,
  stacked,
}: {
  type: OutboxRow['type'] | OutboxRow['type'][];
  match: (payload: Record<string, unknown>) => boolean;
  stacked?: boolean;
}) {
  const cloud = useSession().mode === 'cloud';
  const outbox = useOutbox(false, cloud);
  const router = useRouter();
  const items = cloud ? sentItems(outbox.data ?? [], type, match) : [];
  if (!items.length) return null;
  return (
    <RowGroup>
      {items.map((item) => (
        <EntityRow
          key={item.id}
          testID={`sent-${item.id}`}
          icon={Send}
          stacked={stacked}
          name={item.summary}
          meta={new Date(item.at).toLocaleString()}
          amount={item.amount ? formatMoney(item.amount, item.currency === 'LBP' ? 'LBP' : 'USD') : undefined}
          pill={{ label: item.label, tone: TONE[item.state] }}
          onPress={() => router.push('/(tabs)/suppliers/pending-bills')}
        />
      ))}
    </RowGroup>
  );
}

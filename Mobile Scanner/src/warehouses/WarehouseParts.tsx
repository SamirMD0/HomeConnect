import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Warehouse as WarehouseIcon } from 'lucide-react-native';
import { formatDateTime } from '@shared/money-format';
import { Text } from '../components/ui/text';
import { useLookup } from '../lookup/useLookup';
import { useOutbox } from '../offline/useOutbox';
import { EntityRow, RowGroup, SectionHeader } from '../kit';
import { listWarehouses, type WarehouseMoveRow } from '../stock/warehouse-api';
import { canManageWarehouses, MOVE_REFUSED_HELP, pendingMoves } from './move-model';

/** The warehouses of the branch in view (on a cloud phone, from its own copy). */
export function useWarehouses() {
  const { client, key, scope, session } = useLookup();
  const query = useQuery({ queryKey: key('warehouses'), queryFn: () => listWarehouses(client), enabled: Boolean(client.baseUrl) });
  const role = session.mode === 'cloud' ? session.cloudPairing?.role : session.user?.role;
  const canManage = canManageWarehouses(session.mode, role);
  const rows = (query.data ?? []).filter((row) => !scope.branchId || row.branchId === scope.branchId);
  return { ...query, rows, canManage, branchId: scope.branchId };
}

/** Stock tab entry. A branch without a warehouse shows nothing new, except to the admin who can add one. */
export function WarehousesTile() {
  const router = useRouter();
  const query = useWarehouses();
  if (!query.rows.length && !query.isError && !query.canManage) return null;
  const count = query.rows.filter((row) => row.isActive).length;
  return (
    <RowGroup>
      <EntityRow testID="stock-warehouses" icon={WarehouseIcon} name="Warehouses"
        meta={query.isError ? 'Could not load' : !query.data ? 'Loading…' : count ? `${count} active` : 'None yet'}
        onPress={() => router.push('/(tabs)/stock/warehouses')} />
    </RowGroup>
  );
}

/** Moves saved on this phone that the PC has not applied: waiting, or refused with its reason. */
export function PendingMoves({ branchId, productId }: { branchId: string; productId?: string }) {
  const outbox = useOutbox();
  const rows = pendingMoves(outbox.data ?? [], branchId, productId);
  if (!rows.length) return null;
  return (
    <View testID="pending-moves" className="gap-2">
      <SectionHeader title="Not yet on the shop PC" />
      {rows.map((row) => (
        <View key={row.id} className={row.refused ? 'gap-1 rounded-2xl border border-red-200 bg-red-50 px-4 py-3' : 'gap-1 rounded-2xl border border-border bg-card px-4 py-3'}>
          <Text className="font-sans-semibold text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>{row.summary}</Text>
          <Text className={row.refused ? 'text-sm text-red-700' : 'text-sm text-muted-foreground'} style={{ writingDirection: 'auto', textAlign: 'left' }}>
            {row.refused ? row.message : `Waiting. ${row.message}`}
          </Text>
          {row.refused ? <Text className="text-sm text-red-700">{MOVE_REFUSED_HELP}</Text> : null}
        </View>
      ))}
    </View>
  );
}

export function MoveHistory({ moves }: { moves: WarehouseMoveRow[] }) {
  if (!moves.length) return <Text className="text-sm text-muted-foreground">No moves in the last 90 days.</Text>;
  return (
    <View className="overflow-hidden rounded-2xl border border-border bg-card">
      {moves.map((move, index) => (
        <View key={move.id} className={index ? 'gap-0.5 border-t border-border px-4 py-3' : 'gap-0.5 px-4 py-3'}>
          <Text className="font-sans-semibold text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>{move.productName}</Text>
          <Text className="text-[13px] text-muted-foreground" style={{ writingDirection: 'auto', textAlign: 'left' }}>
            {`${move.quantity} · ${move.from} → ${move.to}`}
          </Text>
          <Text className="text-[13px] text-muted-foreground" style={{ writingDirection: 'auto', textAlign: 'left' }}>
            {`${move.byName} · ${formatDateTime(move.createdAt)}`}
          </Text>
        </View>
      ))}
    </View>
  );
}

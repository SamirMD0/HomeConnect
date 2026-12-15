import { Stack, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { Briefcase, Wallet } from 'lucide-react-native';
import { Text } from '../components/ui/text';
import { refreshFromUser } from '../offline/sync-status';
import { localDate } from '../lookup/filters';
import { useSession } from '../session/SessionProvider';
import { useColors } from '../theme/ThemeProvider';
import { EntityRow, InfoRows, RowGroup, SectionHeader } from '../kit';
import { AsOf, fundsMoney } from '../funds/FundsParts';
import { AdminCloudOnly, ChequeRow } from './ChequeParts';
import { boxesByKind } from './cheque-model';
import { useOwner } from './useOwner';

/** The owner's money at a glance: every figure is the PC's, with the time it was read. */
export function OwnerViewScreen() {
  return (
    <AdminCloudOnly title="Owner view">
      <Owner />
    </AdminCloudOnly>
  );
}

function Owner() {
  const router = useRouter(),
    colors = useColors(),
    session = useSession();
  const owner = useOwner();
  const today = localDate();
  const data = owner.data;
  const summary = data?.summary;
  const names = new Map(session.branch.branches.map((branch) => [branch.id, branch.name]));
  const branches = (data?.branches ?? []).slice().sort((a, b) => (names.get(a.branchId) ?? '').localeCompare(names.get(b.branchId) ?? ''));
  const overdue = summary?.response.chequesOverdue ?? [];
  const dueWeek = summary?.response.chequesDueWeek ?? [];
  const holders = summary?.response.cashHolders ?? [];
  const day = data?.today;
  const open = (id: string) => router.push({ pathname: '/(tabs)/home/cheque/[id]', params: { id } });
  return (
    <>
      <Stack.Screen options={{ title: 'Owner view' }} />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-5 px-4 pb-8 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={false} tintColor={colors.primary} onRefresh={() => void refreshFromUser()} />}
      >
        {!data ? <Text className="text-sm text-muted-foreground">Waiting for the shop PC</Text> : null}

        <View className="gap-2">
          <SectionHeader title="Today" />
          {day ? (
            <>
              <InfoRows rows={[
                ['Sales', fundsMoney(day.response.netSales, 'USD')],
                ['Cost of goods', fundsMoney(day.response.costOfGoods, 'USD')],
                ['Gross profit', fundsMoney(day.response.grossProfit, 'USD')],
                ['Expenses', fundsMoney(day.response.expenses, 'USD')],
                ['Net profit', fundsMoney(day.response.netProfit, 'USD')],
                ['Cost basis', day.response.estimated ? 'Estimated, some costs are missing' : null],
              ]} />
              <AsOf at={day.updatedAt} />
            </>
          ) : <Text className="text-sm text-muted-foreground">Not sent by the shop PC yet</Text>}
        </View>

        <View className="gap-2">
          <SectionHeader title="Cheques" action={{ label: 'All cheques', onPress: () => router.push('/(tabs)/home/cheques') }} />
          {overdue.length || dueWeek.length ? (
            <RowGroup>
              {[...overdue, ...dueWeek].map((cheque) => <ChequeRow key={cheque.id} cheque={cheque} today={today} onPress={() => open(cheque.id)} />)}
            </RowGroup>
          ) : <Text className="text-sm text-muted-foreground">{summary ? 'Nothing overdue or due this week' : 'Not sent by the shop PC yet'}</Text>}
          <AsOf at={summary?.updatedAt} />
        </View>

        <View className="gap-2">
          <SectionHeader title="Still holding cash" />
          {holders.length ? (
            <RowGroup>
              {holders.map((holder) => (
                <EntityRow key={holder.boxId} icon={Wallet} name={holder.userName} amount={fundsMoney(holder.balance, holder.currency)} />
              ))}
            </RowGroup>
          ) : <Text className="text-sm text-muted-foreground">{summary ? 'Nobody holds cash' : 'Not sent by the shop PC yet'}</Text>}
          <AsOf at={summary?.updatedAt} />
        </View>

        {branches.map(({ branchId, summary: branchSummary }) => (
          <View key={branchId} className="gap-2">
            <SectionHeader title={`Boxes · ${names.get(branchId) ?? 'Branch'}`} />
            <RowGroup>
              {boxesByKind(branchSummary.response.boxes).map((box) => (
                <EntityRow key={box.id} icon={Briefcase} name={box.name} meta={box.ownerName ?? undefined}
                  amount={box.notCountedYet ? 'Not counted' : fundsMoney(box.balance, box.currency)} />
              ))}
            </RowGroup>
            <AsOf at={branchSummary.updatedAt} />
          </View>
        ))}
      </ScrollView>
    </>
  );
}

/** Home tile for admins: overdue and due-this-week cheques, opening the owner view. */
export function OwnerTile() {
  const router = useRouter();
  const owner = useOwner();
  if (!owner.enabled) return null;
  const summary = owner.data?.summary;
  const overdue = summary?.response.chequesOverdue?.length ?? 0;
  const week = summary?.response.chequesDueWeek?.length ?? 0;
  return (
    <View className="gap-1.5">
      <RowGroup>
        <EntityRow
          testID="home-owner"
          icon={Briefcase}
          name="Owner view"
          meta={summary ? `${overdue} overdue · ${week} due this week` : 'Waiting for the shop PC'}
          pill={overdue ? { label: 'Overdue', tone: 'danger' } : undefined}
          onPress={() => router.push('/(tabs)/home/owner')}
        />
      </RowGroup>
      <AsOf at={summary?.updatedAt} />
    </View>
  );
}

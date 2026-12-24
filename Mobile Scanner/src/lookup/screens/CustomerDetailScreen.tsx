import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { BookCheck, ChevronDown, ChevronUp, FileText, MessageCircle, Phone, PiggyBank, ShoppingCart, Wallet } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { getCustomer, getCustomerFinancial, getCustomerStatement } from '../../api/customers-api';
import { useLookup } from '../useLookup';
import { contactPhone, localDate } from '../filters';
import { Text } from '../../components/ui/text';
import { Skeleton } from '../../components/ui/misc';
import { cn } from '../../lib/utils';
import { Pressable } from '../../ui/Pressable';
import { useColors } from '../../theme/ThemeProvider';
import {
  ActionRow,
  BreakdownBar,
  EntityRowSkeleton,
  HeroChips,
  InlineError,
  MoneyHero,
  ProfileHeader,
  ProgressRow,
  RowGroup,
  Tabs,
  Timeline,
  type RowAction,
} from '../../kit';
import {
  debtActivity,
  depositHeldText,
  monthsBack,
  profileChips,
  shortDate,
  statementActivity,
  planRows,
  tierLabels,
  tierTone,
} from '../../customers/customer-model';
import { openContact } from './CustomersScreen';
import { addDepositRoute } from '../../deposits/deposit-model';
import { listDeposits } from '../../deposits/deposit-reads';
import { DepositList } from '../../deposits/DepositList';
import { SentRows } from '../../offline/SentRows';
import { useFeature } from '../../navigation/useFeature';

type Tab = 'activity' | 'plans' | 'deposits' | 'info';

/**
 * Customer profile: identity with contact icons, the balance hero with its
 * breakdown, round actions, then Activity / Plans / Deposits / Info tabs in place.
 * Every amount is the PC's own figure.
 */
export function CustomerDetailScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>(),
    { client, key, session } = useLookup(),
    router = useRouter();
  const [tab, setTab] = useState<Tab>('activity');
  const customer = useQuery({ queryKey: key('customer', { id }), queryFn: () => getCustomer(client, id) });
  const financial = useQuery({ queryKey: key('customer-financial', { id }), queryFn: () => getCustomerFinancial(client, id) });
  // Activity: the last 6 months of the statement (debts, payments, running balance).
  const today = localDate();
  const range = { from: monthsBack(today, 5), to: today };
  const statement = useQuery({
    queryKey: key('customer-statement', { id, ...range }),
    queryFn: () => getCustomerStatement(client, id, range),
    // The cloud copy has no statements; Activity falls back to debts and plans.
    enabled: session.mode !== 'cloud',
    retry: false,
  });
  const data = customer.data,
    totals = financial.data?.summary;
  const tier = data?.financial?.tier;
  const branchName =
    session.branch.branches.find((branch) => branch.id === data?.branchId)?.name ?? session.branch.selected?.name;

  const available = useFeature();
  const actions: RowAction[] = [
    ...(available('customerPayment') && session.can('payments.create')
      ? [{ label: 'Pay', icon: Wallet, onPress: () => router.push({ pathname: '/(tabs)/sell/collect/[id]', params: { id } }) }]
      : []),
    ...(session.mode === 'cloud' && session.can('payments.create')
      ? [{ label: 'Cheque', icon: BookCheck, tone: 'neutral' as const, onPress: () => router.push({ pathname: '/(tabs)/sell/customer/[id]/cheque', params: { id } }) }]
      : []),
    ...(session.can('orders.create')
      ? [{ label: 'Order', icon: ShoppingCart, tone: 'neutral' as const, onPress: () => router.push({ pathname: '/(tabs)/sell/new-order', params: { customerId: id } }) }]
      : []),
    ...(available('statement')
      ? [{
          label: 'Statement',
          icon: FileText,
          tone: 'neutral' as const,
          onPress: () => router.push({ pathname: '/(tabs)/sell/customer/[id]/statement', params: { id } }),
        }]
      : []),
    ...(available('deposits') && session.can('payments.create')
      ? [{ label: 'Deposit', icon: PiggyBank, tone: 'neutral' as const, onPress: () => router.push(addDepositRoute(id)) }]
      : []),
  ];

  // Open items first; paid ones fold away under "Paid (n)".
  const rows = financial.data ? planRows(financial.data) : [];
  const openRows = rows.filter((row) => !row.done),
    paidRows = rows.filter((row) => row.done);
  const [showPaid, setShowPaid] = useState(false);
  const targetIds = new Set([...(financial.data?.debts ?? []).map((debt) => debt.id), ...(financial.data?.installmentPlans ?? []).map((plan) => plan.id)]);
  const colors = useColors();
  // The same figure as the Deposits tab. An older PC does not send it: `held` stays undefined.
  const deposits = useQuery({ queryKey: key('deposits', { status: 'HELD', customerId: id, held: true }), queryFn: () => listDeposits(client, { status: 'HELD', customerId: id, page: 1 }), retry: false });
  const held = session.mode === 'cloud' && !data?.deposits ? undefined : deposits.data?.summary.held;
  const activity =
    statement.data && !statement.isError
      ? statementActivity(statement.data)
      : financial.data && (session.mode === 'cloud' || statement.isError)
        ? debtActivity(financial.data)
        : undefined;

  return (
    <>
      <Stack.Screen options={{ title: 'Customer' }} />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 px-4 pb-28 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        refreshControl={
          <RefreshControl
            refreshing={customer.isRefetching || financial.isRefetching}
            onRefresh={() => {
              void customer.refetch();
              void financial.refetch();
              if (session.mode !== 'cloud') void statement.refetch();
            }}
          />
        }
      >
        {customer.isError ? (
          <InlineError message={customer.error?.message ?? 'Customer not loaded'} onRetry={() => void customer.refetch()} />
        ) : !data ? (
          <View className="flex-row items-center gap-3">
            <Skeleton className="h-14 w-14 rounded-full bg-slate-200" />
            <Skeleton className="h-6 w-48 rounded-md bg-slate-200" />
          </View>
        ) : (
          <ProfileHeader
            name={data.name}
            meta={[branchName, data.phone].filter(Boolean).join(' · ')}
            ring={tier ? tierTone[tier] : undefined}
            chips={[
              ...(!data.isActive ? [{ label: 'Archived', tone: 'neutral' as const }] : []),
              ...(tier && tier !== 'NO_ACTIVITY' && tier !== 'CURRENT' ? [{ label: tierLabels[tier] ?? tier, tone: tierTone[tier] ?? 'neutral' }] : []),
            ]}
            contacts={
              data.phone
                ? [
                    { label: 'Call', icon: Phone, onPress: () => openContact(`tel:+${contactPhone(data.phone)}`) },
                    { label: 'WhatsApp', icon: MessageCircle, onPress: () => openContact(`https://wa.me/${contactPhone(data.phone)}`) },
                  ]
                : []
            }
          />
        )}

        <MoneyHero
          testID="customer-hero"
          label="Balance due"
          value={totals ? formatMoney(totals.totalOutstanding) : undefined}
          error={financial.isError ? 'Not loaded' : undefined}
          tone={totals && Number(totals.overdueAmount ?? 0) > 0 ? 'danger' : undefined}
          onPress={financial.isError ? () => void financial.refetch() : undefined}
        >
          {totals ? (
            <>
              {/* Single debts + plans make up the balance; overdue and deposits are chips (they overlap or sit outside it). */}
              <BreakdownBar
                parts={[
                  { key: 'debts', label: 'Single debts', value: totals.singleDebtOutstanding, tone: 'brand', display: formatMoney(totals.singleDebtOutstanding) },
                  { key: 'plans', label: 'Plans', value: totals.installmentPlanOutstanding, tone: 'warning', display: formatMoney(totals.installmentPlanOutstanding) },
                ]}
              />
              <HeroChips chips={profileChips(totals, held)} />
            </>
          ) : null}
        </MoneyHero>

        <ActionRow actions={actions} />

        {/* Payments sent from this phone, shown at once; the PC's figures follow. */}
        <SentRows type="customer_payment.create" match={(payload) => targetIds.has(String(payload.targetId))} />

        <Tabs<Tab>
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'activity', label: 'Activity' },
            { value: 'plans', label: 'Plans', count: financial.data ? openRows.length : undefined },
            { value: 'deposits', label: 'Deposits' },
            { value: 'info', label: 'Info' },
          ]}
        />

        {tab === 'activity' ? (
          activity ? (
            <View className="gap-2">
              <Timeline
                entries={activity}
                opening={statement.data ? { label: `Opening ${shortDate(range.from)}`, value: formatMoney(statement.data.openingBalance) } : undefined}
                closing={statement.data ? { label: 'Now', value: formatMoney(statement.data.closingBalance) } : undefined}
                empty="No activity in 6 months"
              />
              {session.mode === 'cloud' || statement.isError ? (
                <Text className="text-xs text-muted-foreground">Debts and plans · payments on shop Wi-Fi</Text>
              ) : null}
            </View>
          ) : financial.isError ? (
            <InlineError message="Activity not loaded" onRetry={() => void financial.refetch()} />
          ) : (
            <RowGroup>
              <EntityRowSkeleton count={4} />
            </RowGroup>
          )
        ) : null}

        {tab === 'plans' ? (
          !financial.data ? (
            financial.isError ? (
              <InlineError message="Plans not loaded" onRetry={() => void financial.refetch()} />
            ) : (
              <RowGroup>
                <EntityRowSkeleton count={3} />
              </RowGroup>
            )
          ) : rows.length === 0 ? (
            <Text className="py-8 text-center text-sm text-muted-foreground">No plans or debts</Text>
          ) : (
            <View className="gap-3">
              {openRows.length ? (
                <RowGroup>
                  {openRows.map((row) => (
                    <ProgressRow key={row.key} testID={row.key} title={row.title} meta={row.meta} amount={row.amount} progress={row.progress} tone={row.tone} pill={row.pill} />
                  ))}
                </RowGroup>
              ) : (
                <Text className="py-4 text-center text-sm text-muted-foreground">Nothing open</Text>
              )}
              {paidRows.length ? (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: showPaid }}
                    onPress={() => setShowPaid((value) => !value)}
                    className="min-h-11 flex-row items-center justify-between rounded-2xl px-1 active:bg-muted"
                  >
                    <Text className="font-sans-semibold text-sm text-muted-foreground">{`Paid (${paidRows.length})`}</Text>
                    {showPaid ? <ChevronUp size={18} color={colors['slate-500']} /> : <ChevronDown size={18} color={colors['slate-500']} />}
                  </Pressable>
                  {showPaid ? (
                    <RowGroup>
                      {paidRows.map((row) => (
                        <ProgressRow key={row.key} testID={row.key} title={row.title} meta={row.meta} progress={row.progress} tone={row.tone} pill={row.pill} />
                      ))}
                    </RowGroup>
                  ) : null}
                </>
              ) : null}
            </View>
          )
        ) : null}

        {tab === 'deposits' ? <DepositList customerId={id} /> : null}

        {tab === 'info' && data ? (
          <View className="overflow-hidden rounded-2xl border border-border bg-card">
            {[
              ['Branch', branchName],
              ['Phone', data.phone],
              ['Address', data.address],
              ['Notes', data.notes],
              ['Paid so far', totals ? formatMoney(totals.totalPaid) : undefined],
              ['Total invoiced', totals?.totalObligated !== undefined ? formatMoney(totals.totalObligated) : undefined],
              ['Deposit', totals ? depositHeldText(totals, held) : undefined],
              ['Last payment', totals?.lastPaymentDate ? shortDate(totals.lastPaymentDate) : undefined],
            ]
              .filter((row): row is [string, string] => Boolean(row[1]))
              .map(([label, value], index) => (
                <View key={label} className={cn('min-h-12 flex-row gap-3 px-4 py-3', index > 0 && 'border-t border-border')}>
                  <Text className="w-28 text-sm text-muted-foreground">{label}</Text>
                  <Text className="flex-1 text-right text-sm" style={{ writingDirection: 'auto', fontVariant: ['tabular-nums'] }}>
                    {value}
                  </Text>
                </View>
              ))}
          </View>
        ) : null}
      </ScrollView>
    </>
  );
}


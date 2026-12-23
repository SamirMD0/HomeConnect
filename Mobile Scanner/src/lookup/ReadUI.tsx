import { useState, type PropsWithChildren, type ReactNode } from 'react';
import { FONT_SCALE_CAP } from '../components/ui/text';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { theme } from '../theme';
import { MoneyText } from '../components/MoneyText';
import { AppButton } from '../components/AppButton';
import { ErrorState } from '../components/ErrorState';
import { EmptyState } from '../components/EmptyState';
import type { Currency } from '@shared/lookup-contracts';
import { LOOKUP_PAGE_SIZE } from './pagination';
import { cloudMode } from '../offline/cloud-mode';
import { refreshFromUser } from '../offline/sync-status';
export const readStyles = StyleSheet.create({
  title: { ...theme.text.headline, color: theme.colors.text },
  subtitle: { ...theme.text.label, fontWeight: '400', color: theme.colors.muted },
  // Grouped facts sit on the quiet blue-grey ground, no border (design system).
  card: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radius.md,
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 },
  label: { ...theme.text.label, fontWeight: '400', color: theme.colors.muted, flex: 1 },
  value: {
    ...theme.text.bodyStrong,
    color: theme.colors.text,
    flexShrink: 1,
    textAlign: 'right',
  },
  section: { ...theme.text.titleSmall, color: theme.colors.text },
});
export function ReadScreen({
  children,
  refreshing = false,
  onRefresh,
}: PropsWithChildren<{ refreshing?: boolean; onRefresh: () => void }>) {
  return (
    <ScrollView
      contentContainerStyle={{
        padding: theme.spacing.lg,
        paddingBottom: 112,
        gap: theme.spacing.lg,
        // Tablets and landscape: a readable column instead of edge-to-edge.
        width: '100%',
        maxWidth: 760,
        alignSelf: 'center',
        flexGrow: 1,
        backgroundColor: theme.colors.background,
      }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void (async () => { if (cloudMode()) await refreshFromUser(); onRefresh(); })()}
          tintColor={theme.colors.brand}
        />
      }
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}
export function Card({ title, children }: PropsWithChildren<{ title?: string }>) {
  return (
    <View style={readStyles.card}>
      {title && (
        <Text maxFontSizeMultiplier={FONT_SCALE_CAP} accessibilityRole="header" style={readStyles.section}>
          {title}
        </Text>
      )}
      {children}
    </View>
  );
}
export function Field({
  label,
  value,
  money = false,
  currency = 'USD',
  incoming = false,
}: {
  label: string;
  value: unknown;
  money?: boolean;
  currency?: Currency;
  incoming?: boolean;
}) {
  return (
    <View style={readStyles.row}>
      <Text maxFontSizeMultiplier={FONT_SCALE_CAP} style={readStyles.label}>{label}</Text>
      {money ? (
        <MoneyText
          value={typeof value === 'string' ? value : ''}
          currency={currency}
          direction={incoming ? 'in' : 'out'}
          style={{ flexShrink: 1, textAlign: 'right' }}
        />
      ) : (
        <Text maxFontSizeMultiplier={FONT_SCALE_CAP} selectable style={readStyles.value}>
          {value === null || value === undefined || value === '' ? '—' : String(value)}
        </Text>
      )}
    </View>
  );
}
export function ReadState({
  query,
}: {
  query: { isPending: boolean; isError: boolean; error: Error | null; refetch(): Promise<unknown> };
}) {
  return query.isPending ? (
    <View style={{ padding: 32 }}>
      <ActivityIndicator color={theme.colors.brand} />
    </View>
  ) : query.isError ? (
    <ErrorState
      message={query.error?.message ?? 'Could not load this page.'}
      onRetry={() => void query.refetch()}
    />
  ) : null;
}
export function PagedRows<T>({
  title,
  rows,
  render,
  rowKey,
}: {
  title: string;
  rows: T[];
  render: (row: T) => ReactNode;
  rowKey: (row: T) => string;
}) {
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(rows.length / LOOKUP_PAGE_SIZE));
  const current = Math.min(page, totalPages);
  return (
    <View style={{ gap: 12 }}>
      <Text maxFontSizeMultiplier={FONT_SCALE_CAP} accessibilityRole="header" style={readStyles.section}>
        {title}
      </Text>
      {rows.length ? (
        rows
          .slice((current - 1) * LOOKUP_PAGE_SIZE, current * LOOKUP_PAGE_SIZE)
          .map((row) => <View key={rowKey(row)}>{render(row)}</View>)
      ) : (
        <EmptyState title="No records" message="Nothing in this period." />
      )}
      {totalPages > 1 && (
        <View style={{ gap: 8 }}>
          <Text maxFontSizeMultiplier={FONT_SCALE_CAP} style={readStyles.subtitle}>
            Page {current} of {totalPages}
          </Text>
          <AppButton
            label="Previous page"
            variant="secondary"
            disabled={current === 1}
            onPress={() => setPage(current - 1)}
          />
          <AppButton
            label="Next page"
            variant="secondary"
            disabled={current === totalPages}
            onPress={() => setPage(current + 1)}
          />
        </View>
      )}
    </View>
  );
}

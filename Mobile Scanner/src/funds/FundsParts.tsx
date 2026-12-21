import type { ReactNode } from 'react';
import { View } from 'react-native';
import { ArrowLeftRight, Receipt, Wallet } from 'lucide-react-native';
import { formatDateTime, formatMoney } from '@shared/money-format';
import { Text } from '../components/ui/text';
import { EmptyState } from '../components/EmptyState';
import { Pressable } from '../ui/Pressable';
import { cn } from '../lib/utils';
import { EntityRow, displayDate } from '../kit';
import { useSession } from '../session/SessionProvider';
import { voucherStatus, voucherTitle, type Currency, type Voucher } from './funds-model';

export const fundsMoney = (amount: string | null | undefined, currency: Currency) => (amount == null ? '—' : formatMoney(amount, currency));

/** The funds box reaches the phone through the cloud pairing. */
export function CloudOnly({ children }: { children: ReactNode }) {
  const session = useSession();
  if (session.mode !== 'cloud')
    return <EmptyState title="Funds box" message="Pair this phone with the cloud to use the funds box." />;
  return <>{children}</>;
}

/** "As of" for a PC figure: when the shop PC read it. */
export function AsOf({ at }: { at?: string | null }) {
  return <Text className="text-xs text-muted-foreground">{at ? `As of ${formatDateTime(at)}` : 'Not synced yet'}</Text>;
}

export function ChoiceChips<T extends string>({ label, options, value, onChange }: {
  label: string; options: { value: T; label: string }[]; value: T | null | undefined; onChange: (value: T) => void;
}) {
  return (
    <View className="gap-2">
      <Text className="font-sans-semibold text-sm text-foreground">{label}</Text>
      <View accessibilityRole="radiogroup" className="flex-row flex-wrap gap-2">
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              onPress={() => onChange(option.value)}
              className={cn('min-h-11 items-center justify-center rounded-full border px-4 py-1.5', selected ? 'border-primary bg-primary' : 'border-border bg-card active:bg-muted')}
            >
              <Text className={cn('font-sans-semibold text-sm', selected ? 'text-primary-foreground' : 'text-foreground')} style={{ writingDirection: 'auto' }}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function VoucherRow({ voucher }: { voucher: Voucher }) {
  const status = voucherStatus(voucher.status);
  const route = [voucher.fromBox?.name, voucher.toBox?.name].filter(Boolean).join(' → ');
  return (
    <EntityRow
      icon={voucher.sourceType === 'BOX_TRANSFER' ? ArrowLeftRight : voucher.sourceType === 'EXPENSE' ? Receipt : Wallet}
      name={`${voucherTitle(voucher)} · ${voucher.number}`}
      meta={[displayDate(voucher.businessDate), route].filter(Boolean).join(' · ')}
      amount={fundsMoney(voucher.amount, voucher.currency)}
      pill={voucher.status === 'POSTED' && voucher.sourceType !== 'BOX_TRANSFER' ? undefined : status}
    />
  );
}

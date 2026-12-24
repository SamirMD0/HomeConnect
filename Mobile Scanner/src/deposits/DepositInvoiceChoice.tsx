import { View } from 'react-native';
import { invoiceText, type DepositInvoice } from '@shared/deposits';
import { formatMoney } from '@shared/money-format';
import { Text } from '../components/ui/text';
import { cn } from '../lib/utils';
import { Pressable } from '../ui/Pressable';

/** The invoice a deposit is for. Full-width rows: a long product name gets its own line, the money goes under it. */
export function DepositInvoiceChoice({ invoices, value, onChange, optional = false }: {
  invoices: DepositInvoice[]; value: string | null | undefined; onChange: (id: string | null) => void; optional?: boolean;
}) {
  const options = [
    ...(optional ? [{ id: null, name: 'No invoice yet', left: '' }] : []),
    ...invoices.map((item) => ({ id: item.id, name: invoiceText(item), left: `${formatMoney(item.balance, item.currency)} left` })),
  ];
  return (
    <View className="gap-2">
      <Text className="font-sans-semibold text-sm text-foreground">Invoice</Text>
      <View accessibilityRole="radiogroup" className="gap-2">
        {options.map((option) => {
          const selected = option.id === (value ?? null);
          return (
            <Pressable key={option.id ?? 'none'} accessibilityRole="radio" accessibilityState={{ selected }} onPress={() => onChange(option.id)}
              className={cn('min-h-11 justify-center rounded-2xl border px-4 py-2.5', selected ? 'border-primary bg-primary' : 'border-border bg-card active:bg-muted')}>
              <Text className={cn('font-sans-semibold text-sm', selected ? 'text-primary-foreground' : 'text-foreground')} style={{ writingDirection: 'auto' }}>{option.name}</Text>
              {option.left ? <Text className={cn('text-[13px]', selected ? 'text-primary-foreground' : 'text-muted-foreground')}>{option.left}</Text> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

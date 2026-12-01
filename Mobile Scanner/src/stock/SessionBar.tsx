import { View } from 'react-native';
import { ClipboardCheck } from 'lucide-react-native';
import { Text } from '../components/ui/text';
import { DockedBar, PrimaryButton } from '../kit';

/**
 * Docked bar for a scanning session: "14 items · 63 units" on the left and a
 * Review button that opens the list to edit, remove and submit.
 */
export function SessionBar({ items, units, onReview, disabled, testID }: { items: number; units: number; onReview: () => void; disabled?: boolean; testID?: string }) {
  return (
    <DockedBar>
      <View className="min-w-0 flex-1">
        <Text className="font-sans-bold text-lg" style={{ fontVariant: ['tabular-nums'] }}>
          {`${items} ${items === 1 ? 'item' : 'items'}`}
        </Text>
        <Text className="text-[13px] text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>
          {`${units} ${units === 1 ? 'unit' : 'units'}`}
        </Text>
      </View>
      <View className="w-40 flex-row">
        <PrimaryButton testID={testID} label="Review" icon={ClipboardCheck} disabled={disabled || items === 0} onPress={onReview} />
      </View>
    </DockedBar>
  );
}

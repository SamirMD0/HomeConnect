import { View } from 'react-native';
import { Text } from '../components/ui/text';
import { useSession } from '../session/SessionProvider';

export function BranchStockNote({ legacy = false }: { legacy?: boolean }) {
  const { branch } = useSession();
  return <View className="border-b border-border bg-card px-4 py-3">
    <Text className="font-sans-semibold text-sm" style={{ writingDirection: 'auto' }}>
      {legacy ? 'Shop total / إجمالي المتجر' : branch.selected ? `Branch stock / مخزون الفرع: ${branch.selected.name}` : 'Select a branch to change stock / اختر فرعًا لتغيير المخزون'}
    </Text>
    <Text className="mt-1 text-xs text-muted-foreground" style={{ writingDirection: 'auto' }}>{legacy ? 'Sync stock data before counting or changing stock. / زامن بيانات المخزون أولًا.' : 'Queued changes stay in this branch / التغييرات المحفوظة تبقى في هذا الفرع'}</Text>
  </View>;
}

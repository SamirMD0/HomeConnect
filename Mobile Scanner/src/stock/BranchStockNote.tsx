import { View } from 'react-native';
import { Text } from '../components/ui/text';
import { useSession } from '../session/SessionProvider';

export function BranchStockNote({ legacy = false }: { legacy?: boolean }) {
  const { branch } = useSession();
  return <View className="border-b border-border bg-card px-4 py-3">
    <Text className="font-sans-semibold text-sm" style={{ writingDirection: 'auto' }}>
      {legacy ? 'Shop total' : branch.selected ? `Branch stock: ${branch.selected.name}` : 'Select a branch to change stock'}
    </Text>
    <Text className="mt-1 text-xs text-muted-foreground" style={{ writingDirection: 'auto' }}>{legacy ? 'Sync stock data before counting or changing stock.' : 'Queued changes stay in this branch'}</Text>
  </View>;
}

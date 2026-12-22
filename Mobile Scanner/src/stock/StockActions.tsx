import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { ListRow } from '../components/ListRow';
import { useFeature } from '../navigation/useFeature';

/** Stock tab shortcuts. Counting corrects totals, which the PC allows administrators only. */
export function StockActions() {
  const available = useFeature(),
    router = useRouter();
  return (
    <View style={{ gap: 8 }}>
      <ListRow
        title="Price check"
        icon="pricetag-outline"
        onPress={() => router.push('/(tabs)/stock/price-check')}
      />
      {available('receive') && (
        <ListRow
          title="Receive from supplier"
          icon="cube-outline"
          onPress={() => router.push('/(tabs)/stock/receive')}
        />
      )}
      {available('count') && (
        <ListRow
          title="Stock count"
          icon="clipboard-outline"
          onPress={() => router.push('/(tabs)/stock/count')}
        />
      )}
    </View>
  );
}

import { useState } from 'react';
import { Image, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import type { BillRead } from '@shared/lookup-contracts';
import { getBillImage } from '../api/supplier-lookup-api';
import { useLookup } from '../lookup/useLookup';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { InlineError } from '../kit';

/** A bill photo loaded with the login header (never a token in the URL). Tap to enlarge. */
export function BillPreview({ bill, compact = false }: { bill: Pick<BillRead, 'id' | 'branchId'> & Partial<BillRead>; compact?: boolean }) {
  const { client, key, session } = useLookup();
  const [large, setLarge] = useState(!compact);
  const image = useQuery({
    queryKey: key('bill-image', { id: bill.id }),
    queryFn: () => getBillImage(client, bill as BillRead),
    gcTime: 60_000,
    enabled: session.mode !== 'cloud',
  });
  if (session.mode === 'cloud') return <Text className="text-sm text-muted-foreground">Photo available on the shop Wi-Fi</Text>;
  return (
    <View className="gap-2">
      {image.isError ? <InlineError message={image.error?.message ?? 'Photo not loaded'} onRetry={() => void image.refetch()} /> : null}
      {image.isPending ? <View className="h-40 rounded-2xl bg-muted" /> : null}
      {image.data ? (
        <Pressable
          accessibilityRole="imagebutton"
          accessibilityLabel={large ? 'Supplier bill photo, tap to shrink' : 'Supplier bill photo, tap to enlarge'}
          onPress={() => setLarge((value) => !value)}
          className="overflow-hidden rounded-2xl bg-muted"
        >
          <Image source={{ uri: image.data }} resizeMode="contain" style={{ width: '100%', height: large ? 480 : 160 }} />
        </Pressable>
      ) : null}
      {compact && image.data ? (
        <Text className="text-xs text-muted-foreground">{large ? 'Tap the photo to shrink it' : 'Tap the photo to read it'}</Text>
      ) : null}
    </View>
  );
}

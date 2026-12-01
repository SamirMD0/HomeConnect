import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ActivityIndicator, Image, Modal, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChevronLeft, ChevronRight, X } from 'lucide-react-native';
import type { BillRead } from '@shared/lookup-contracts';
import { getBillImage } from '../api/supplier-lookup-api';
import { useLookup } from '../lookup/useLookup';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { InlineError, StatusPill } from '../kit';
import type { KitTone } from '../kit/tone';

const WHITE = '#FFFFFF';

/**
 * Full-screen bill photo: the page on black, a page switcher for multi-page
 * bills, and the screen's own actions docked at the bottom. A local photo
 * (`uri`) shows as is; a PC bill loads with the login header.
 */
export function BillViewer({
  visible,
  title,
  meta,
  status,
  page,
  uri,
  pageIndex = 0,
  pageCount = 1,
  onPage,
  onClose,
  error,
  children,
}: {
  visible: boolean;
  title: string;
  meta?: string;
  status?: { label: string; tone: KitTone };
  /** A PC bill page; its photo is fetched. */
  page?: Pick<BillRead, 'id' | 'branchId'> & Partial<BillRead>;
  /** A photo already on the phone (pending upload). */
  uri?: string;
  pageIndex?: number;
  pageCount?: number;
  onPage?: (index: number) => void;
  onClose: () => void;
  error?: string | null;
  /** Docked actions (or a pick list) under the photo. */
  children?: ReactNode;
}) {
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <SafeAreaView style={{ flex: 1, backgroundColor: '#0B0F14' }}>
        <View className="flex-row items-center gap-3 px-4 py-3">
          <View className="min-w-0 flex-1">
            <Text numberOfLines={1} className="font-sans-bold text-base" style={{ color: WHITE, writingDirection: 'auto', textAlign: 'left' }}>
              {title}
            </Text>
            {meta ? (
              <Text numberOfLines={1} className="text-xs" style={{ color: '#CBD5E1' }}>
                {meta}
              </Text>
            ) : null}
          </View>
          {status ? <StatusPill label={status.label} tone={status.tone} /> : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onClose}
            className="h-11 w-11 items-center justify-center rounded-full bg-white/10 active:bg-white/20"
          >
            <X size={20} color={WHITE} />
          </Pressable>
        </View>

        <View className="flex-1 px-2">{visible ? <Photo page={page} uri={uri} /> : null}</View>

        {pageCount > 1 && onPage ? (
          <View className="flex-row items-center justify-center gap-4 py-2">
            <PageButton label="Previous page" disabled={pageIndex === 0} onPress={() => onPage(pageIndex - 1)} icon="prev" />
            <Text className="text-sm" style={{ color: WHITE, fontVariant: ['tabular-nums'] }}>{`Page ${pageIndex + 1} of ${pageCount}`}</Text>
            <PageButton label="Next page" disabled={pageIndex >= pageCount - 1} onPress={() => onPage(pageIndex + 1)} icon="next" />
          </View>
        ) : null}

        <View className="gap-3 rounded-t-3xl bg-card px-4 pb-4 pt-4">
          {error ? <InlineError message={error} /> : null}
          {children}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

function Photo({ page, uri }: { page?: Pick<BillRead, 'id' | 'branchId'> & Partial<BillRead>; uri?: string }) {
  const { client, key, session } = useLookup();
  const cloud = session.mode === 'cloud';
  const image = useQuery({
    queryKey: key('bill-image', { id: page?.id }),
    queryFn: () => getBillImage(client, page as BillRead),
    enabled: Boolean(page) && !uri && !cloud,
    staleTime: 10 * 60_000,
  });
  const source = uri ?? image.data;
  if (source)
    return <Image accessibilityLabel="Supplier bill photo" source={{ uri: source }} resizeMode="contain" style={{ flex: 1, width: '100%' }} />;
  if (cloud && !uri)
    return (
      <View className="flex-1 items-center justify-center">
        <Text className="text-sm" style={{ color: '#CBD5E1' }}>
          Photo available on the shop Wi-Fi
        </Text>
      </View>
    );
  if (image.isError)
    return (
      <View className="flex-1 justify-center px-4">
        <InlineError message={image.error?.message ?? 'Photo not loaded'} onRetry={() => void image.refetch()} />
      </View>
    );
  return (
    <View className="flex-1 items-center justify-center">
      <ActivityIndicator color={WHITE} />
    </View>
  );
}

function PageButton({ label, disabled, onPress, icon }: { label: string; disabled: boolean; onPress: () => void; icon: 'prev' | 'next' }) {
  const Icon = icon === 'prev' ? ChevronLeft : ChevronRight;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      className="h-11 w-11 items-center justify-center rounded-full bg-white/10 active:bg-white/20"
      style={{ opacity: disabled ? 0.35 : 1 }}
    >
      <Icon size={22} color={WHITE} />
    </Pressable>
  );
}

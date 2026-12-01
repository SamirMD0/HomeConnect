import { useQuery } from '@tanstack/react-query';
import { Package } from 'lucide-react-native';
import { useState } from 'react';
import { Image, View } from 'react-native';
import { fetchAuthedImage } from '../../api/hc-image';
import { useLookup } from '../../lookup/useLookup';
import { cn } from '../../lib/utils';

export interface ProductImageSource {
  id: string;
  name?: string;
  imageUrl?: string | null;
  image?: { updatedAt: string } | null;
}

/**
 * Where a product's photo stands: an uploaded PC photo (fetched with the
 * login token, cached per product and version) or an external link. The
 * cloud copy shows no photos. `ready` is true only once there is a photo to
 * draw; `markFailed` is called by the <Image> when it cannot load, so a
 * layout can fall back to its compact, no-photo form.
 */
export function useProductPhoto(product: ProductImageSource) {
  const { client, key, session } = useLookup();
  const [failed, setFailed] = useState(false);
  const uploaded = Boolean(product.image);
  const cloud = session.mode === 'cloud';
  const photo = useQuery({
    queryKey: key('product-image', { id: product.id, v: product.image?.updatedAt ?? '' }),
    queryFn: () => fetchAuthedImage(client, `/products/${encodeURIComponent(product.id)}/image`),
    enabled: uploaded && !cloud,
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    retry: 1,
  });
  const uri = cloud ? undefined : uploaded ? photo.data : (product.imageUrl ?? undefined);
  return { uri: failed ? undefined : uri, ready: Boolean(uri) && !failed, markFailed: () => setFailed(true) };
}

/** The quiet box icon used when a product has no photo the phone can show. */
export function NoPhoto({ width, height, className, label }: { width: number; height: number; className?: string; label?: string }) {
  return (
    <View
      style={{ width, height }}
      className={cn('items-center justify-center overflow-hidden rounded-lg border border-border bg-slate-50', className)}
      accessibilityLabel={label ? `${label}, no photo` : undefined}
    >
      <Package size={Math.round(Math.min(width, height) * 0.45)} color="#8FA3AD" />
    </View>
  );
}

/**
 * The product's photo from the PC as a square tile, or the box icon when
 * there is none or it fails to load (rows stay aligned).
 */
export function ProductImage({ product, size = 48, className }: { product: ProductImageSource; size?: number; className?: string }) {
  const { uri, markFailed } = useProductPhoto(product);
  if (!uri) return <NoPhoto width={size} height={size} className={className} label={product.name} />;
  return (
    <View style={{ width: size, height: size }} className={cn('items-center justify-center overflow-hidden rounded-lg border border-border bg-white', className)}>
      <Image
        source={{ uri }}
        resizeMode="contain"
        onError={markFailed}
        accessibilityLabel={product.name ? `Photo of ${product.name}` : 'Product photo'}
        style={{ width: size, height: size }}
      />
    </View>
  );
}

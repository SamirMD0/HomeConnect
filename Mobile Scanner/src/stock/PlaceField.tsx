import { View } from 'react-native';
import { Text } from '../components/ui/text';
import { ChoiceChips } from '../funds/FundsParts';
import { InlineError } from '../kit';
import { PLACE_GONE, PLACES_FAILED, placeGone, usePlaces, type Places } from './places';

/**
 * Where the pieces stand, for one record's own branch. The shop floor is the
 * starting choice; nothing at all is drawn when the branch has no warehouse.
 * `value` is the warehouse id, or '' for the shop floor.
 */
export function PlaceField({ places, value, onChange, label = 'Place', floorLabel = 'Shop floor', floorHeld, hideCounts = false }: {
  places: Places; value: string; onChange: (value: string) => void;
  label?: string; floorLabel?: string; floorHeld?: number; hideCounts?: boolean;
}) {
  if (places.status === 'loading') return <Text className="text-xs text-muted-foreground">Reading the places…</Text>;
  if (places.status === 'error') return <InlineError message={PLACES_FAILED} onRetry={places.retry} />;
  const gone = placeGone(places, value);
  if (places.status === 'none' && !gone) return null;
  const floor = floorHeld ?? places.data?.shopFloor;
  const said = (name: string, quantity: number | undefined) => (hideCounts || quantity === undefined ? name : `${name} (${quantity})`);
  return (
    <View className="gap-1">
      <ChoiceChips label={label} value={value} onChange={onChange} options={[
        { value: '', label: said(floorLabel, floor) },
        ...(places.data?.warehouses ?? []).map((place) => ({ value: place.id, label: said(place.name, place.quantity) })),
      ]} />
      {gone ? <Text accessibilityRole="alert" className="text-sm text-destructive">{PLACE_GONE}</Text> : null}
    </View>
  );
}

/**
 * The branch total broken down, under the total that stays the main figure.
 * Nothing shows until a warehouse is known, so other branches look as before.
 */
export function StockByPlace({ places, testID }: { places: Places; testID?: string }) {
  if (places.status === 'error') return <InlineError message={PLACES_FAILED} onRetry={places.retry} />;
  if (places.status !== 'ready') return null;
  const rows = [{ id: '', name: 'Shop floor', quantity: places.data!.shopFloor }, ...places.data!.warehouses];
  return (
    <View testID={testID} className="gap-1 pl-3">
      {rows.map((row) => (
        <View key={row.id} className="flex-row items-start gap-3">
          <Text className="min-w-0 flex-1 text-sm text-muted-foreground" style={{ writingDirection: 'auto', textAlign: 'left' }}>{row.name}</Text>
          <Text className="text-sm tabular-nums text-muted-foreground">{row.quantity}</Text>
        </View>
      ))}
    </View>
  );
}

export function BranchPlaceLines({ productId, branchId }: { productId: string; branchId: string }) {
  return <StockByPlace testID={`places-${branchId}`} places={usePlaces(productId, branchId)} />;
}

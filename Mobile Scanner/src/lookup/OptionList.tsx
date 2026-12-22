import { useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { Check } from 'lucide-react-native';
import { SearchBar } from '../components/SearchBar';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { cn } from '../lib/utils';
import { useColors } from '../theme/ThemeProvider';
import { useDebouncedSearch } from './FilterControls';

export type ListOption = { value: string; label: string; count?: number };

/**
 * A searchable single-choice list (brands). Virtualised, and the search is
 * debounced, so hundreds of names do not lag the phone. Never put it inside a
 * ScrollView of the same direction.
 */
export function OptionList({
  options,
  value,
  onSelect,
  noneLabel,
  label,
  allowNew,
}: {
  options: readonly ListOption[];
  value: string;
  onSelect: (value: string) => void;
  /** The first row, which clears the choice. */
  noneLabel: string;
  label: string;
  /** A typed name that is not in the list can be added (brands in the product form). */
  allowNew?: boolean;
}) {
  const colors = useColors();
  const [search, setSearch] = useState('');
  const term = useDebouncedSearch(search).toLocaleLowerCase();
  const rows = useMemo<ListOption[]>(() => {
    const shown = term ? options.filter((option) => option.label.toLocaleLowerCase().includes(term)) : options;
    const extra = allowNew && term && !options.some((option) => option.label.toLocaleLowerCase() === term) ? [{ value: search.trim(), label: `Add “${search.trim()}”` }] : [];
    return [{ value: '', label: noneLabel }, ...extra, ...shown];
  }, [options, term, noneLabel, allowNew, search]);
  return (
    <View className="flex-1 gap-2">
      <SearchBar label={`Search ${label.toLowerCase()}`} value={search} onChangeText={setSearch} placeholder={`Search ${label.toLowerCase()}`} />
      <FlatList
        data={rows}
        keyExtractor={(option) => `${option.value}|${option.label}`}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={14}
        windowSize={7}
        renderItem={({ item }) => {
          const selected = item.value === value;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => onSelect(item.value)}
              className="min-h-12 flex-row items-center gap-3 rounded-xl px-2 py-2 active:bg-muted"
            >
              <Text numberOfLines={2} className={cn('min-w-0 flex-1 text-base', selected && 'font-sans-bold')} style={{ writingDirection: 'auto', textAlign: 'left' }}>
                {item.label}
              </Text>
              {item.count !== undefined ? (
                <Text className="text-[13px] text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>
                  {item.count}
                </Text>
              ) : null}
              {selected ? <Check size={18} color={colors.primary} /> : null}
            </Pressable>
          );
        }}
        ListEmptyComponent={<Text className="py-6 text-center text-sm text-muted-foreground">No match</Text>}
      />
    </View>
  );
}

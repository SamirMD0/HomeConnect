import { useEffect, useState, type ReactNode } from 'react';
import { ScrollView, TextInput, View, useWindowDimensions } from 'react-native';
import { ChevronLeft, ChevronRight, Search, SlidersHorizontal, X } from 'lucide-react-native';
import { Pressable } from '../ui/Pressable';
import { Text, FONT_SCALE_CAP } from '../components/ui/text';
import { cn } from '../lib/utils';
import { useColors } from '../theme/ThemeProvider';
import { BottomSheet } from './BottomSheet';

export type Chip<T extends string> = { value: T; label: string; count?: number };

/**
 * One row of status chips with counts, plus an optional filter button that
 * shows how many sheet filters are on. Scrolls sideways when it overflows.
 */
export function StatusChips<T extends string>({
  chips,
  value,
  onChange,
  onFilter,
  activeFilters = 0,
}: {
  chips: Chip<T>[];
  value: T;
  onChange: (value: T) => void;
  onFilter?: () => void;
  activeFilters?: number;
}) {
  const colors = useColors();
  return (
    <View className="flex-row items-center gap-2">
      {/* The chips scroll inside their own clipped box, so the filter button stays pinned beside them. */}
      <View className="min-w-0 flex-1 overflow-hidden">
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 pr-1">
        {chips.map((chip) => (
          <ChoiceChip
            key={chip.value}
            label={chip.label}
            count={chip.count}
            selected={chip.value === value}
            onPress={() => onChange(chip.value)}
          />
        ))}
      </ScrollView>
      </View>
      {onFilter ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={activeFilters ? `Filters, ${activeFilters} on` : 'Filters'}
          onPress={onFilter}
          className={cn(
            'h-10 min-w-10 flex-row items-center justify-center gap-1 rounded-full border px-2.5',
            activeFilters ? 'border-primary bg-brand-50' : 'border-border bg-card',
            'active:opacity-80'
          )}
        >
          <SlidersHorizontal size={18} color={activeFilters ? colors['brand-700'] : colors.foreground} />
          {activeFilters ? <Text className="font-sans-bold text-xs text-brand-700">{activeFilters}</Text> : null}
        </Pressable>
      ) : null}
    </View>
  );
}

export function ChoiceChip({
  label,
  count,
  selected,
  onPress,
  onRemove,
}: {
  label: string;
  count?: number;
  selected: boolean;
  onPress?: () => void;
  /** Shows an × for an active filter chip. */
  onRemove?: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole={onRemove ? 'button' : 'radio'}
      accessibilityState={{ selected }}
      accessibilityLabel={onRemove ? `Remove ${label}` : count !== undefined ? `${label}, ${count}` : label}
      onPress={onRemove ?? onPress}
      className={cn(
        'min-h-11 flex-row items-center gap-1.5 rounded-full border px-3.5 py-1',
        selected ? 'border-foreground bg-foreground' : 'border-border bg-card',
        'active:opacity-80'
      )}
    >
      <Text numberOfLines={1} className={cn('font-sans-semibold text-sm', selected ? 'text-background' : 'text-foreground')}>
        {label}
      </Text>
      {count !== undefined ? (
        <Text
          className={cn('font-sans-semibold text-xs', selected ? 'text-background/70' : 'text-muted-foreground')}
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {count > 999 ? '999+' : count}
        </Text>
      ) : null}
      {onRemove ? <X size={14} color={selected ? colors.background : colors.foreground} /> : null}
    </Pressable>
  );
}

export type FilterSection = {
  key: string;
  title: string;
  options: { value: string; label: string }[];
  /** Long lists (brands, categories) get a search field; names only, filtered on the phone. */
  searchable?: boolean;
  /**
   * Long lists (brands, categories): the section shows as one row with the current
   * choice, and opens its own virtualised list inside the sheet instead of a wall of chips.
   */
  picker?: {
    /** Words for the current value ("Any", "TV → LED"). */
    valueLabel: (value: string) => string;
    render: (api: { value: string; onSelect: (value: string) => void }) => ReactNode;
  };
};

/**
 * Options to show for a searchable section: the "Any" option (empty value)
 * and the selected one always first, then names matching the search.
 */
export function visibleOptions(options: { value: string; label: string }[], selected: string | undefined, query: string) {
  const term = query.trim().toLocaleLowerCase();
  const pinned = options.filter((option) => option.value === '' || option.value === selected);
  const rest = options.filter(
    (option) => option.value !== '' && option.value !== selected && (!term || option.label.toLocaleLowerCase().includes(term))
  );
  return [...pinned, ...rest];
}

/**
 * Filter sheet: single-choice chip groups (branch, tier, sort...) edited as a
 * draft and applied together. `children` adds custom fields (date range).
 */
export function FilterSheet({
  visible,
  onClose,
  title = 'Filters',
  sections,
  values,
  defaults,
  onApply,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  sections: FilterSection[];
  values: Record<string, string>;
  defaults: Record<string, string>;
  onApply: (values: Record<string, string>) => void;
  children?: ReactNode;
}) {
  const [draft, setDraft] = useState(values);
  const [queries, setQueries] = useState<Record<string, string>>({});
  const [page, setPage] = useState<string | null>(null);
  const colors = useColors();
  const { height } = useWindowDimensions();
  const open = sections.find((section) => section.key === page && section.picker);
  useEffect(() => {
    if (visible) {
      setDraft(values);
      setQueries({});
      setPage(null);
    }
    // Only reset the draft when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={open ? open.title : title}
      // A virtualised list cannot sit in a ScrollView of the same direction.
      scrollable={!open}
      footer={open ? undefined : <FilterFooter onClear={() => setDraft(defaults)} onApply={() => { onApply(draft); onClose(); }} />}
    >
      {open?.picker ? (
        <View style={{ height: Math.round(height * 0.6) }} className="gap-2">
          <Pressable accessibilityRole="button" accessibilityLabel={`Back to ${title}`} onPress={() => setPage(null)} className="min-h-11 flex-row items-center gap-1 self-start rounded-xl pr-3 active:bg-muted">
            <ChevronLeft size={20} color={colors.primary} />
            <Text className="font-sans-semibold text-sm text-primary">{title}</Text>
          </Pressable>
          <View className="min-h-0 flex-1">
            {open.picker.render({
              value: draft[open.key] ?? '',
              onSelect: (next) => {
                setDraft((current) => ({ ...current, [open.key]: next }));
                setPage(null);
              },
            })}
          </View>
        </View>
      ) : (
      <View className="gap-5">
        {sections.map((section) => section.picker ? (
          <Pressable
            key={section.key}
            accessibilityRole="button"
            accessibilityLabel={`${section.title}: ${section.picker.valueLabel(draft[section.key] ?? '')}`}
            onPress={() => setPage(section.key)}
            className="min-h-14 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-4 py-2 active:bg-muted"
          >
            <View className="min-w-0 flex-1">
              <Text className="text-xs text-muted-foreground">{section.title}</Text>
              <Text numberOfLines={1} className="font-sans-semibold text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                {section.picker.valueLabel(draft[section.key] ?? '')}
              </Text>
            </View>
            <ChevronRight size={18} color={colors['muted-foreground']} />
          </Pressable>
        ) : (
          <View key={section.key} className="gap-2.5">
            <Text className="font-sans-semibold text-sm text-muted-foreground">{section.title}</Text>
            {section.searchable ? (
              <View className="h-11 flex-row items-center gap-2 rounded-xl bg-muted px-3">
                <Search size={16} color={colors['slate-500']} />
                <TextInput
                  maxFontSizeMultiplier={FONT_SCALE_CAP}
                  accessibilityLabel={`Search ${section.title.toLowerCase()}`}
                  placeholder={`Search ${section.title.toLowerCase()}`}
                  placeholderTextColor={colors['slate-400']}
                  value={queries[section.key] ?? ''}
                  onChangeText={(value) => setQueries((current) => ({ ...current, [section.key]: value }))}
                  autoCorrect={false}
                  className="h-11 flex-1 font-sans text-sm text-foreground"
                />
              </View>
            ) : null}
            <View className="flex-row flex-wrap gap-2">
              {(section.searchable ? visibleOptions(section.options, draft[section.key], queries[section.key] ?? '') : section.options).map((option) => (
                <ChoiceChip
                  key={option.value}
                  label={option.label}
                  selected={draft[section.key] === option.value}
                  onPress={() => setDraft((current) => ({ ...current, [section.key]: option.value }))}
                />
              ))}
            </View>
          </View>
        ))}
        {children}
      </View>
      )}
    </BottomSheet>
  );
}

function FilterFooter({ onClear, onApply }: { onClear: () => void; onApply: () => void }) {
  return (
    <>
      <SheetButton label="Clear" onPress={onClear} />
      <SheetButton primary label="Apply" onPress={onApply} />
    </>
  );
}

export function SheetButton({ label, onPress, primary }: { label: string; onPress: () => void; primary?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className={cn(
        'min-h-12 flex-1 items-center justify-center rounded-full px-3 py-2',
        primary ? 'bg-primary active:bg-brand-700' : 'border border-border bg-card active:bg-muted'
      )}
    >
      <Text className={cn('font-sans-bold text-base', primary ? 'text-primary-foreground' : 'text-foreground')}>{label}</Text>
    </Pressable>
  );
}

/** Count of sheet filters that differ from their defaults. */
export function activeFilterCount(values: Record<string, string>, defaults: Record<string, string>) {
  return Object.keys(defaults).filter((key) => values[key] !== defaults[key]).length;
}

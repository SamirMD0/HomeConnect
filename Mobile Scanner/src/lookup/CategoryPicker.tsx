import { useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react-native';
import { SearchBar } from '../components/SearchBar';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { cn } from '../lib/utils';
import { useColors } from '../theme/ThemeProvider';
import { useDebouncedSearch } from './FilterControls';
import { searchCategories, type CategoryNode, type CategoryTree } from './category-tree';

type Row =
  | { kind: 'all'; key: string; label: string; node: CategoryNode | null }
  | { kind: 'node'; key: string; node: CategoryNode; withPath: boolean };

/**
 * Family → Sub-family → Category as full-width rows (name, count, chevron).
 * `filter` mode lets any level be chosen ("All of Fans"); `assign` mode (the
 * product form) only lets a category that can hold products be chosen.
 * Virtualised; search finds a name at any level.
 */
export function CategoryPicker({
  tree,
  value,
  onSelect,
  mode,
  noneLabel = 'Any category',
}: {
  tree: CategoryTree;
  value: string;
  onSelect: (id: string) => void;
  mode: 'filter' | 'assign';
  noneLabel?: string;
}) {
  const colors = useColors();
  const [trail, setTrail] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const term = useDebouncedSearch(search);
  const here = trail.length ? tree.byId.get(trail[trail.length - 1]!) : undefined;

  const rows = useMemo<Row[]>(() => {
    if (term) {
      const found = searchCategories(tree, term).filter((node) => mode === 'filter' || node.assignable || node.children.length === 0);
      return found.map((node) => ({ kind: 'node', key: node.id, node, withPath: true }));
    }
    const list = here ? here.children : tree.roots;
    return [
      ...(here ? [] : [{ kind: 'all', key: 'none', label: noneLabel, node: null } as Row]),
      ...(here && mode === 'filter' ? [{ kind: 'all', key: `all-${here.id}`, label: `All of ${here.name}`, node: here } as Row] : []),
      ...list.map((node) => ({ kind: 'node', key: node.id, node, withPath: false }) as Row),
    ];
  }, [term, tree, here, mode, noneLabel]);

  const choose = (node: CategoryNode | null) => onSelect(node?.id ?? '');
  const activate = (node: CategoryNode) => {
    if (!term && node.children.length) return setTrail((current) => [...current, node.id]);
    // A family that only opens in assign mode is never chosen; searching can reach it, so open it.
    if (mode === 'assign' && node.children.length) {
      setSearch('');
      return setTrail([node.id]);
    }
    choose(node);
  };

  return (
    <View className="flex-1 gap-2">
      <SearchBar label="Search categories" value={search} onChangeText={setSearch} placeholder="Search categories" />
      {!term && here ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Back${here.parentPath ? ` to ${here.parentPath.split(' → ').pop()}` : ' to all families'}`}
          onPress={() => setTrail((current) => current.slice(0, -1))}
          className="min-h-11 flex-row items-center gap-1 rounded-xl px-1 active:bg-muted"
        >
          <ChevronLeft size={20} color={colors.primary} />
          <Text numberOfLines={1} className="min-w-0 flex-1 font-sans-semibold text-sm text-primary" style={{ writingDirection: 'auto', textAlign: 'left' }}>
            {[...(here.parentPath ? here.parentPath.split(' → ') : []), here.name].join(' › ')}
          </Text>
        </Pressable>
      ) : null}
      <FlatList
        data={rows}
        keyExtractor={(row) => row.key}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={14}
        windowSize={7}
        renderItem={({ item }) => {
          if (item.kind === 'all') {
            const selected = (item.node?.id ?? '') === value;
            return (
              <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={() => choose(item.node)} className="min-h-12 flex-row items-center gap-3 rounded-xl px-2 py-2 active:bg-muted">
                <Text numberOfLines={2} className={cn('min-w-0 flex-1 text-base', selected ? 'font-sans-bold' : 'font-sans-semibold')} style={{ writingDirection: 'auto', textAlign: 'left' }}>
                  {item.label}
                </Text>
                {item.node?.count !== undefined && tree.counted ? <Count value={item.node.count} /> : null}
                {selected ? <Check size={18} color={colors.primary} /> : null}
              </Pressable>
            );
          }
          const node = item.node;
          const opens = !term && node.children.length > 0;
          const selected = node.id === value;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${node.name}${node.count !== undefined && tree.counted ? `, ${node.count} products` : ''}${opens ? ', opens its sub-categories' : ''}`}
              accessibilityState={{ selected }}
              onPress={() => activate(node)}
              className="min-h-12 flex-row items-center gap-3 rounded-xl px-2 py-2 active:bg-muted"
            >
              <View className="min-w-0 flex-1">
                <Text numberOfLines={2} className={cn('text-base', selected && 'font-sans-bold')} style={{ writingDirection: 'auto', textAlign: 'left' }}>
                  {node.name}
                </Text>
                {item.withPath && node.parentPath ? (
                  <Text numberOfLines={1} className="text-xs text-muted-foreground" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                    {node.parentPath}
                  </Text>
                ) : null}
              </View>
              {tree.counted && node.count !== undefined ? <Count value={node.count} /> : null}
              {selected ? <Check size={18} color={colors.primary} /> : null}
              {opens ? <ChevronRight size={18} color={colors['muted-foreground']} /> : null}
            </Pressable>
          );
        }}
        ListEmptyComponent={<Text className="py-6 text-center text-sm text-muted-foreground">No match</Text>}
      />
    </View>
  );
}

function Count({ value }: { value: number }) {
  return (
    <Text className="text-[13px] text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>
      {value}
    </Text>
  );
}

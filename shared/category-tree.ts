/**
 * Family → Sub-family → Category as plain data (no React Native).
 * Built from `id`, `name`, `parentId`; `path` ("Family → Sub → Category") is the
 * fallback when a copy of the records has no parentId.
 */
export interface CategoryInput {
  id: string;
  name: string;
  path?: string;
  parentId?: string | null;
  isActive?: boolean;
  assignable?: boolean;
  /** Products directly in this category, when the source knows it. */
  productCount?: number;
}

export interface CategoryNode {
  id: string;
  name: string;
  /** 1 = Family, 2 = Sub-family, 3 = Category. */
  level: number;
  /** "Family → Sub-family" above this node; empty for a family. */
  parentPath: string;
  assignable: boolean;
  /** Products in this node and everything below it; undefined when no counts are known. */
  count?: number;
  children: CategoryNode[];
}

export interface CategoryTree {
  roots: CategoryNode[];
  byId: Map<string, CategoryNode>;
  /** True when counts are known, so rows can show them and empty ones were hidden. */
  counted: boolean;
  /** Active products with no category, when the source can count them (the phone's copy). */
  uncategorized?: number;
}

export const PATH_SEPARATOR = ' → ';

export const UNCATEGORIZED = 'uncategorized';
export const LEVEL_NAMES = ['Family', 'Sub-family', 'Category'] as const;
export const LEVEL_HEADINGS = ['Families', 'Sub-families', 'Categories'] as const;

/**
 * @param counts active products per category id (the phone's copy). Without it the
 * rows' own `productCount` is used (the PC); with neither, no counts are shown.
 * @param hideEmpty hide empty sub-families and categories (needs counts). Families
 * always stay, and a family with no products at all keeps its children so the
 * drill-down still works.
 */
export function buildCategoryTree(
  rows: readonly CategoryInput[],
  options: { counts?: Readonly<Record<string, number>>; uncategorized?: number; hideEmpty?: boolean; assignableOnly?: boolean } = {}
): CategoryTree {
  const active = rows.filter((row) => row.isActive !== false);
  const ids = new Set(active.map((row) => row.id));
  const byPath = new Map<string, string>();
  for (const row of active) if (row.path) byPath.set(row.path, row.id);

  // Parent of each row: parentId when the record has the key, else the path minus its last segment.
  const parentOf = new Map<string, string | null>();
  for (const row of active) {
    let parent: string | null = null;
    if (row.parentId !== undefined) parent = row.parentId;
    else if (row.path?.includes(PATH_SEPARATOR)) parent = byPath.get(row.path.slice(0, row.path.lastIndexOf(PATH_SEPARATOR))) ?? null;
    parentOf.set(row.id, parent && parent !== row.id && ids.has(parent) ? parent : null);
  }
  // A cycle has no root: cut it at the first row we meet so every row is reachable.
  for (const row of active) {
    const seen = new Set<string>([row.id]);
    let cursor = parentOf.get(row.id) ?? null;
    while (cursor) {
      if (seen.has(cursor)) {
        parentOf.set(row.id, null);
        break;
      }
      seen.add(cursor);
      cursor = parentOf.get(cursor) ?? null;
    }
  }

  const hasCounts = Boolean(options.counts) || active.some((row) => typeof row.productCount === 'number');
  const own = (row: CategoryInput) => (options.counts ? (options.counts[row.id] ?? 0) : (row.productCount ?? 0));
  const nodes = new Map<string, CategoryNode>();
  for (const row of active)
    nodes.set(row.id, { id: row.id, name: row.name, level: 1, parentPath: '', assignable: row.assignable !== false, count: hasCounts ? own(row) : undefined, children: [] });
  const roots: CategoryNode[] = [];
  const byName = (a: CategoryNode, b: CategoryNode) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  for (const row of active) {
    const node = nodes.get(row.id)!;
    const parent = parentOf.get(row.id);
    (parent ? nodes.get(parent)!.children : roots).push(node);
  }

  // Roll counts up, fill parent paths, and prune.
  const finish = (node: CategoryNode, parentPath: string, level: number): CategoryNode | null => {
    node.parentPath = parentPath;
    node.level = Math.min(3, level);
    const next = node.children.map((child) => finish(child, parentPath ? `${parentPath}${PATH_SEPARATOR}${node.name}` : node.name, level + 1)).filter((child): child is CategoryNode => child !== null);
    node.children = next.sort(byName);
    if (hasCounts) node.count = (node.count ?? 0) + next.reduce((sum, child) => sum + (child.count ?? 0), 0);
    // Assigning a product needs a leaf: a family with sub-families only opens.
    if (options.assignableOnly && !next.length && !node.assignable) return null;
    return node;
  };
  const kept = roots.map((root) => finish(root, '', 1)).filter((node): node is CategoryNode => node !== null).sort(byName);
  if (options.hideEmpty && hasCounts) {
    const prune = (node: CategoryNode, keepAll: boolean) => {
      if (!keepAll) node.children = node.children.filter((child) => Boolean(child.count));
      node.children.forEach((child) => prune(child, keepAll));
    };
    kept.forEach((family) => prune(family, !family.count));
  }
  const byId = new Map<string, CategoryNode>();
  const index = (node: CategoryNode) => {
    byId.set(node.id, node);
    node.children.forEach(index);
  };
  kept.forEach(index);
  return { roots: kept, byId, counted: hasCounts, uncategorized: options.uncategorized };
}

/** Categories whose name contains `term`, at any level, with their parent path for context. */
export function searchCategories(tree: CategoryTree, term: string, limit = 60): CategoryNode[] {
  const wanted = term.trim().toLocaleLowerCase();
  if (!wanted) return [];
  const out: CategoryNode[] = [];
  for (const node of tree.byId.values()) {
    if (node.name.toLocaleLowerCase().includes(wanted)) out.push(node);
    if (out.length >= limit) break;
  }
  return out;
}

/** "Family → Sub → Category" for the chosen id, or the fallback. */
export function categoryLabel(tree: CategoryTree, id: string, fallback = 'Any'): string {
  if (id === UNCATEGORIZED) return 'No category';
  const node = id ? tree.byId.get(id) : undefined;
  if (!node) return fallback;
  return node.parentPath ? `${node.parentPath}${PATH_SEPARATOR}${node.name}` : node.name;
}

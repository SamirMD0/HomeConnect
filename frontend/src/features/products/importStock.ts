import type { ProductImportDecision as Decision, ProductImportPreviewRow as Row } from './types/product.types';

export function branchCount(row: Row, decision: Decision | undefined, branchId?: string) {
  const match = row.matches.find(m => m.id === (decision?.targetProductId ?? row.suggestedDecision?.targetProductId));
  return match?.branchStock?.find(stock => stock.branchId === branchId && stock.counted);
}

export function importStock(rows: Row[], decisions: Record<number, Decision>, branchId?: string) {
  const byId = new Map(rows.map(row => [row.rowNumber, row]));
  const pendingPlacement: number[] = [];
  const groups = new Map<string, number[]>();
  const lines = rows.map(row => {
    const choice = decisions[row.rowNumber];
    const root = choice?.action === 'COMBINE' ? byId.get(choice.targetRowNumber!) ?? row : row;
    const decision = decisions[root.rowNumber];
    const here = branchCount(root, decision, branchId);
    const merge = decision?.action === 'MERGE';
    const resolved = root.status === 'READY' || (root.status !== 'INVALID' ? !!decision : decision?.quantity !== undefined);
    const target = merge && root.matches.find(m => m.id === decision.targetProductId);
    const pending = !!target && !here && !!target.unassignedQuantity && decision.inventoryAction !== 'KEEP' &&
      (!branchId || decision.placeUnassignedIn !== branchId);
    if (pending && root === row) pendingPlacement.push(row.rowNumber);
    const save = !pending && resolved && (merge ? !!decision?.targetProductId && (decision.inventoryAction === 'RECONCILE' ||
      (!here && decision.inventoryAction === 'OPEN_BRANCH')) : !decision || decision.action === 'CREATE');
    const key = merge && save ? 'product:' + decision.targetProductId : 'row:' + root.rowNumber;
    const units = (choice?.quantity ?? row.quantity) - (row.missingQuantity ?? 0);
    const parts = groups.get(key) ?? [];
    parts.push(units);
    groups.set(key, parts);
    return { row, key, parts, save, here, merge, units };
  });
  let saved = 0;
  let skipped = 0;
  const omitted: Row[] = [];
  const counted = new Set<string>();
  const details = new Map(lines.map(line => {
    const { row, key, parts, save, here, merge } = line;
    const net = parts.reduce((sum,n) => sum + n, 0);
    if (!counted.has(key)) {
      if (save) saved += Math.max(0, net);
      else skipped += Math.max(0, net);
      counted.add(key);
    }
    if (!save && (merge || row.matches.length)) omitted.push(row);
    const now = here?.quantity ?? (merge ? 'Not counted' : '—');
    const after = save ? Math.max(0, net) : now;
    const sum = parts.length > 1 ? parts.join(' + ') + ' = ' + net : '';
    return [row.rowNumber, { now, after, sum, quantity: Math.max(0, net) }] as const;
  }));
  return { pendingPlacement, saved, skipped, omitted, details };
}

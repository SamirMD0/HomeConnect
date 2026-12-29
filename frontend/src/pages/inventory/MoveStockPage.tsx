import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRightLeft, X } from 'lucide-react';
import { displayModel } from '../../../../shared/product-model';
import {
  Button, Card, DetailHeader, FormField, Input, Select, Table, TablePanel, buttonClasses, type Column,
} from '../../components/ui';
import { ConfirmPopup } from '../../components/ui/ConfirmPopup';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { useBranchScope } from '../../features/branches/scope/BranchScopeProvider';
import { createClientIdempotencyKey } from '../../features/customer-financial/utils/idempotency-key';
import { StockError } from '../../features/inventory/components/BranchStock';
import { PlaceError, SHOP_FLOOR, usePlaces } from '../../features/inventory/warehouses/places';
import {
  MAX_MOVE_LINES, invalidateStockQueries, warehouseKeys, warehousesApi, type MoveStockBatchInput, type ProductAtPlaces,
} from '../../features/inventory/warehouses/warehouses.api';
import { ProductPicker } from '../../features/products/components/ProductPicker';
import { ProductImageView } from '../../features/products/components/ProductImageView';
import { saveError } from '../../features/sales-orders/utils/sales-errors';

const FLOOR = 'floor';
const LIST = '/inventory/warehouses';
const CHECK = { en: 'Check the move history', ar: 'تحقق من سجل النقل' };

/** Inventory screens are English only; the server answers in both languages. */
const english = (message: string) => message.replace(/\s\/\s(?=[\u0600-\u06FF])[\s\S]*$/, '');

/** The refusal in this screen's words: a product name can hold " / Arabic" itself, so the server's text cannot be cut there. */
const refusal = (error: unknown, nameOf: (productId: string) => string | undefined, place: string) => {
  const answer = (error as { response?: { data?: { error?: { code?: string; details?: { lines?: { productId: string; available: number }[] } } } } } | null)?.response?.data?.error;
  if (answer?.code !== 'INSUFFICIENT_PLACE_STOCK' || !answer.details?.lines?.length) return english(saveError(error, CHECK, 'The stock was not moved'));
  return `Not enough ${place}: ${answer.details.lines.map((line) => `${nameOf(line.productId) ?? 'a product'} (${line.available})`).join(', ')}. Nothing was moved.`;
};

/** Only an address inside the app: `//host` would leave it. */
const safeBack = (value: string | null) => value && value.startsWith('/') && !value.startsWith('//') ? value : LIST;
/** No answer, or the server broke: the move may have happened. */
const answerLost = (error: unknown) => {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  return status === undefined || status >= 500;
};
const heldAt = (item: ProductAtPlaces, place: string) => place === FLOOR ? item.shopFloor : item.warehouses.find((row) => row.id === place)?.quantity ?? 0;

/** Moves pieces of several products between two places of one branch. All staff, no approval. */
export function MoveStockPage() {
  const scope = useBranchScope();
  const [params] = useSearchParams();
  const branchId = params.get('branch') || (scope.selection?.kind === 'branch' ? scope.selection.branchId : '');
  const back = safeBack(params.get('back'));
  const branch = scope.branches.find((row) => row.id === branchId);
  const problem = !branchId ? 'Choose one branch at the top to move stock.'
    : scope.branches.length && !branch ? 'You cannot move stock in this branch.' : null;
  if (problem) {
    return <div className="space-y-5">
      <DetailHeader backTo={back} backLabel="Back" title="Move stock" />
      <Card role="alert">{problem}</Card>
    </div>;
  }
  return <MoveForm key={branchId} branchId={branchId} branchName={branch?.name} back={back} />;
}

function MoveForm({ branchId, branchName, back }: { branchId: string; branchName?: string; back: string }) {
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const from = params.get('from') || FLOOR;
  // Out of a warehouse the goods go to the shop floor; off the floor the person says which warehouse.
  const to = params.get('to') ?? (from === FLOOR ? '' : FLOOR);
  const ids = [...new Set((params.get('products') ?? '').split(',').filter(Boolean))].slice(0, MAX_MOVE_LINES);
  const address = (patch: Record<string, string>) => setParams((current) => {
    const next = new URLSearchParams(current);
    next.set('branch', branchId);
    for (const [name, value] of Object.entries(patch)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    return next;
  }, { replace: true });

  const [opened, setOpened] = useState(() => ids.join());
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [nextFrom, setNextFrom] = useState<string | null>(null);
  const [done, setDone] = useState<{ pieces: number; products: number; from: string; to: string; history: string } | null>(null);
  const request = useRef<{ signature: string; key: string } | null>(null);
  /** The move whose answer never came. */
  const [lostSignature, setLostSignature] = useState('');
  const once = useSingleSubmit();
  const branch = usePlaces(branchId);
  const stock = useQuery({
    queryKey: warehouseKeys.places(branchId, ids),
    queryFn: () => warehousesApi.places(branchId, ids),
    enabled: ids.length > 0,
  });
  // Figures already read stay on screen while the list is read again, and when that read fails.
  const [seen, setSeen] = useState<{ read?: unknown; items: ReadonlyMap<string, ProductAtPlaces> }>({ items: new Map() });
  if (stock.data && seen.read !== stock.data) {
    setSeen({ read: stock.data, items: new Map([...seen.items, ...stock.data.items.map((item) => [item.productId, item] as const)]) });
  }

  const placeName = (id: string) => id === FLOOR ? SHOP_FLOOR : branch.warehouses.find((row) => row.id === id)?.name ?? 'Unavailable warehouse';
  const inPlace = (id: string) => id === FLOOR ? 'on the shop floor' : `in ${placeName(id)}`;
  const placeGone = [from, to].some((id) => id && id !== FLOOR && branch.gone(id));
  const samePlace = Boolean(to) && from === to;

  const lines = ids.map((productId) => {
    const item = stock.data?.items.find((row) => row.productId === productId) ?? seen.items.get(productId);
    const missing = Boolean(stock.data) && !stock.data!.items.some((row) => row.productId === productId);
    const text = quantities[productId] ?? '';
    const units = /^\d+$/.test(text) ? Number(text) : 0;
    const available = item && heldAt(item, from);
    const error = text && units <= 0 ? 'Enter a whole number above zero'
      : available !== undefined && units > available ? `Only ${available} ${inPlace(from)}` : null;
    return { productId, item: missing ? undefined : item, missing, text, units, available, error };
  });
  type Line = (typeof lines)[number];
  const pieces = lines.reduce((sum, line) => sum + line.units, 0);
  const move = {
    fromWarehouseId: from === FLOOR ? null : from, toWarehouseId: to === FLOOR ? null : to,
    lines: lines.map(({ productId, units }) => ({ productId, quantity: units })),
  };
  const signature = JSON.stringify([branchId, move]);
  const ready = !branch.blocked && !placeGone && Boolean(to) && !samePlace && lines.length > 0 && !stock.isError
    && lines.every((line) => line.item && line.units > 0 && !line.error);
  // A lost answer may have moved the goods, so the figures can no longer allow the retry that settles it.
  const retry = lostSignature === signature;

  const mutation = useMutation({ mutationFn: (input: MoveStockBatchInput) => warehousesApi.moveMany(branchId, input) });
  const submit = () => once(async () => {
    if (!ready && !retry) return;
    if (request.current?.signature !== signature) request.current = { signature, key: createClientIdempotencyKey('warehouse-move') };
    try {
      const saved = await mutation.mutateAsync({ ...move, idempotencyKey: request.current.key });
      request.current = null;
      setLostSignature('');
      const warehouse = to === FLOOR ? from : to;
      setDone({ pieces: saved.pieces, products: lines.length, from: placeName(from), to: placeName(to), history: `${LIST}/${warehouse}?tab=moves` });
    } catch (error) {
      // Shown from the mutation's own state, beside what was typed.
      setLostSignature(answerLost(error) ? signature : '');
    }
    void invalidateStockQueries(client);
  })();

  const changeFrom = (next: string) => {
    const empty = lines.filter((line) => line.item && heldAt(line.item, next) === 0);
    if (empty.length) return setNextFrom(next);
    applyFrom(next, []);
  };
  const applyFrom = (next: string, drop: string[]) => {
    const target = to === next ? from : to || (next === FLOOR ? '' : FLOOR);
    address({ from: next === FLOOR ? '' : next, to: target, ...(drop.length ? { products: ids.filter((id) => !drop.includes(id)).join(',') } : {}) });
  };
  const emptyAt = nextFrom ? lines.filter((line) => line.item && heldAt(line.item, nextFrom) === 0).map((line) => line.productId) : [];
  // Products the page was opened with are not work to lose; a quantity or another product is.
  const typed = ids.some((id) => quantities[id]) || (ids.length > 0 && ids.join() !== opened);
  const leave = useLeaveWarning(typed && !done, undefined, !params.get('branch'));
  const remove = (productId: string) => address({ products: ids.filter((id) => id !== productId).join(',') });
  const setQuantity = (productId: string, value: string) => setQuantities((current) => ({ ...current, [productId]: value }));

  const name = (line: Line) => line.missing ? 'This product is no longer available' : line.item?.name ?? 'Loading…';
  const title = (line: Line) => <bdi className={`font-semibold ${line.missing ? 'text-red-700' : 'text-slate-900'}`}>{name(line)}</bdi>;
  const photo = (line: Line) => line.item && <span className="flex items-center gap-2">
    <ProductImageView productId={line.productId} image={line.item.image} alt="" className="hidden h-10 w-10 shrink-0 rounded-md border border-slate-200 xl:block" />
    <span dir="ltr" className="min-w-16 break-words text-xs text-slate-500">{displayModel(line.item)}</span>
  </span>;
  const after = (line: Line) => line.item && line.units > 0 && !line.error && to && !samePlace
    ? <span className="block min-w-32 space-y-0.5 text-xs">
      <span className="block">{placeName(from)}: <strong className="tabular-nums">{heldAt(line.item, from) - line.units}</strong></span>
      <span className="block">{placeName(to)}: <strong className="tabular-nums">{heldAt(line.item, to) + line.units}</strong></span>
    </span>
    : <span className="text-slate-400">—</span>;
  const columns: Column<Line>[] = [
    // The name always has the whole row to itself; the figures sit on the line under it.
    { header: 'Product', accessor: photo, longTitle: { applies: () => true, name: title, note: photo } },
    { header: 'At From', align: 'end', accessor: (line) => line.available ?? '—' },
    { header: 'At To', align: 'end', accessor: (line) => line.item && to ? heldAt(line.item, to) : '—' },
    {
      header: 'Quantity',
      accessor: (line) => <div className="w-28 space-y-1">
        <Input aria-label={`Quantity: ${name(line)}`} aria-invalid={Boolean(line.error)} inputMode="numeric" value={line.text}
          disabled={!line.item || mutation.isPending} onChange={(event) => setQuantity(line.productId, event.target.value)} />
        <button type="button" aria-label={`Move everything: ${name(line)}`} disabled={!line.available || mutation.isPending}
          onClick={() => setQuantity(line.productId, String(line.available))} className="text-xs font-semibold text-brand-700 hover:underline disabled:text-slate-400 disabled:no-underline">Move everything</button>
        {line.error && <p role="alert" className="text-xs font-semibold text-red-700">{line.error}</p>}
      </div>,
    },
    { header: 'After', accessor: after },
    {
      header: '',
      accessor: (line) => <Button variant="ghost" size="sm" icon={<X />} disabled={mutation.isPending}
        aria-label={line.missing ? 'Remove unavailable product' : `Remove ${name(line)}`} onClick={() => remove(line.productId)} />,
    },
  ];

  const places = [{ id: FLOOR, name: SHOP_FLOOR }, ...branch.warehouses];
  const options = (chosen: string) => <>
    {places.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
    {chosen && !places.some((row) => row.id === chosen) && <option value={chosen}>Unavailable warehouse</option>}
  </>;
  const header = <DetailHeader backTo={back} backLabel="Back" title="Move stock"
    subtitle={branchName ? <>Between the places of <bdi>{branchName}</bdi>. The branch total stays the same.</> : 'The branch total stays the same.'} />;

  if (done) {
    return <div className="space-y-5">
      {header}
      <Card role="status" className="space-y-3 border-emerald-200 bg-emerald-50">
        <p className="font-semibold text-emerald-900">Moved {done.pieces} {done.pieces === 1 ? 'piece' : 'pieces'} of {done.products} {done.products === 1 ? 'product' : 'products'} from <bdi>{done.from}</bdi> to <bdi>{done.to}</bdi>.</p>
        <div className="flex flex-wrap gap-2">
          <Link to={done.history} className={buttonClasses('secondary')}>See move history</Link>
          <Button variant="secondary" onClick={() => { setDone(null); setQuantities({}); setOpened(''); mutation.reset(); address({ products: '' }); }}>Move more</Button>
        </div>
      </Card>
    </div>;
  }

  return <div className="space-y-5">
    {header}
    {branch.loading && <Card role="status">Loading places…</Card>}
    <PlaceError places={branch} />
    {!branch.blocked && !branch.has && <Card role="alert">This branch has no active warehouse. Stock can only be moved between the shop floor and a warehouse. An administrator can add one in <Link to={LIST} className="font-semibold text-brand-700 hover:underline">Warehouses</Link>.</Card>}
    {!branch.blocked && branch.has && <form noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }} className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_15rem]">
      <div className="min-w-0 space-y-4">
        <Card dense className="grid gap-3 sm:grid-cols-2">
          <FormField label="From">{(field) => <Select {...field} value={from} disabled={mutation.isPending} onChange={(event) => changeFrom(event.target.value)}>{options(from)}</Select>}</FormField>
          <FormField label="To" error={samePlace ? 'Choose two different places' : undefined}>{(field) => <Select {...field} value={to} disabled={mutation.isPending} onChange={(event) => address({ to: event.target.value })}>
            <option value="">Choose a place</option>
            {options(to)}
          </Select>}</FormField>
          {placeGone && <p role="alert" className="text-sm font-semibold text-red-700 sm:col-span-2">That warehouse is no longer available. Choose another place.</p>}
        </Card>
        {/* Enter ends a product search; it must not save the move. */}
        <Card dense onKeyDown={(event) => { if (event.key === 'Enter' && (event.target as Element).tagName === 'INPUT') event.preventDefault(); }}>
          <h2 className="mb-2 text-sm font-semibold text-slate-900">Add a product</h2>
          {ids.length >= MAX_MOVE_LINES
            ? <p className="text-sm text-slate-600">One move carries at most {MAX_MOVE_LINES} products. Save this one, then move the rest.</p>
            : <ProductPicker english resultsOnSearch selectedProductId={null} disabledProductIds={new Set(ids)}
              onSelect={(product) => { if (product && !ids.includes(product.id)) address({ products: [...ids, product.id].join(',') }); }} />}
        </Card>
        {stock.isError && <div className="space-y-2">
          {lines.some((line) => line.item)
            ? <RefreshFailed englishOnly onRetry={() => void stock.refetch()} />
            : <><p className="text-sm font-semibold text-red-700">Could not load the stock of these products.</p><StockError error={stock.error} /><Button variant="secondary" onClick={() => void stock.refetch()}>Retry</Button></>}
        </div>}
        <TablePanel>
          <Table framed={false} data={lines} columns={columns} keyExtractor={(line) => line.productId}
            emptyState={<p className="p-8 text-center text-sm text-slate-500">No products yet. Search above and choose what to move.</p>} />
        </TablePanel>
      </div>
      <Card dense className="space-y-3 lg:sticky lg:top-4">
        <h2 className="text-base font-semibold text-slate-900">Summary</h2>
        <p className="text-sm text-slate-700"><bdi>{placeName(from)}</bdi> → <bdi>{to ? placeName(to) : 'choose a place'}</bdi></p>
        <dl className="space-y-1 text-sm">
          <div className="flex justify-between gap-3"><dt className="text-slate-500">Products</dt><dd className="font-semibold tabular-nums">{lines.length}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-slate-500">Pieces</dt><dd className="font-semibold tabular-nums">{pieces}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-slate-500">Branch total</dt><dd className="font-semibold">Unchanged</dd></div>
        </dl>
        {mutation.isError && (lines.length > 0 || answerLost(mutation.error)) && <div role="alert" className="space-y-1 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <p dir="auto">{refusal(mutation.error, (id) => lines.find((line) => line.productId === id)?.item?.name, inPlace(from))}</p>
          {answerLost(mutation.error) && to && <Link to={`${LIST}/${to === FLOOR ? from : to}?tab=moves`} className="font-semibold underline">Check the move history</Link>}
        </div>}
        <Button type="submit" className="w-full" icon={<ArrowRightLeft />} disabled={!ready && !retry} isLoading={mutation.isPending}>
          {pieces > 0 ? `Move ${pieces} ${pieces === 1 ? 'piece' : 'pieces'}` : 'Move stock'}
        </Button>
        {!ready && !retry && <p className="text-xs text-slate-500">Choose both places and give every product a quantity it has.</p>}
      </Card>
    </form>}
    {nextFrom && <ConfirmPopup title="Change From?"
      message={`${emptyAt.length} ${emptyAt.length === 1 ? 'product has' : 'products have'} nothing ${inPlace(nextFrom)} and will be removed from this move.`}
      onCancel={() => setNextFrom(null)} onConfirm={() => { applyFrom(nextFrom, emptyAt); setNextFrom(null); }} />}
    {leave.asking && <ConfirmPopup title="Leave this move?" message="The products and quantities you entered will be lost. Confirm leaves; Cancel stays on this page." onCancel={leave.cancel} onConfirm={leave.confirm} />}
  </div>;
}

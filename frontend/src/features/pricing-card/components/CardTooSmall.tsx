import { NameList } from '../../products/components/NameList';

/** Why Print is off: these cards would come out with a cut name, model or barcode. */
export function CardTooSmall({ cards }: { cards: Array<{ id: string; name: string }> }) {
  if (!cards.length) return null;
  return (
    <div role="alert" className="no-print rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
      <p className="font-semibold">The name, model and barcode do not all fit on {cards.length === 1 ? 'this card' : `${cards.length} cards`}.</p>
      <p>Choose a larger template, or shorten the name. Printing is off until they fit.</p>
      {cards.length > 1 && <NameList names={cards.map((card) => card.name)} />}
    </div>
  );
}

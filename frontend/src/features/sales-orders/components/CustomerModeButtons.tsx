import { Banknote, User } from 'lucide-react';
import { Button } from '../../../components/ui';

/** Quick sale customer choice: Cash (no name) or Choose customer. Shared by New sale and the Scanner quick order. */
export function CustomerModeButtons({ cash, onCash, onChoose, cashDisabledReason }: {
  cash: boolean;
  onCash: () => void;
  onChoose: () => void;
  /** When set, Cash cannot be used and this says why. */
  cashDisabledReason?: string;
}) {
  return <div className="space-y-2">
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Who is buying">
      <Button type="button" variant={cash ? 'primary' : 'secondary'} aria-pressed={cash} disabled={Boolean(cashDisabledReason)} icon={<Banknote />} onClick={onCash}>Cash</Button>
      <Button type="button" variant={cash ? 'secondary' : 'primary'} aria-pressed={!cash} icon={<User />} onClick={onChoose}>Choose customer</Button>
    </div>
    {cashDisabledReason && <p className="text-xs text-slate-500">{cashDisabledReason}</p>}
  </div>;
}

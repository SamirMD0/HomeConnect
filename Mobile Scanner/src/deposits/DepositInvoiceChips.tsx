import { invoiceText, type DepositInvoice } from '@shared/deposits';
import { formatMoney } from '@shared/money-format';
import { ChoiceChips } from '../funds/FundsParts';

/** The invoice a new deposit is for, or none yet. */
export function DepositInvoiceChips({ invoices, value, onChange }: { invoices: DepositInvoice[]; value: string | null; onChange: (id: string | null) => void }) {
  return (
    <ChoiceChips label="Invoice" value={value ?? ''} onChange={(id) => onChange(id || null)}
      options={[{ value: '', label: 'No invoice yet' }, ...invoices.map((item) => ({ value: item.id, label: `${invoiceText(item)} · ${formatMoney(item.balance, item.currency)} left` }))]} />
  );
}

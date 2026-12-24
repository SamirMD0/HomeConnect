import { HandCoins } from 'lucide-react';
import { PageHeader } from '../components/ui';
import { AddDepositButton } from '../features/deposits/AddDepositButton';
import { DepositList } from '../features/deposits/DepositList';

export const DepositsPage = () => (
  <div className="space-y-5">
    <PageHeader
      title="Deposits / العربون"
      icon={<HandCoins />}
      description="Money customers paid before getting their goods, with or without an invoice."
      actions={<AddDepositButton />}
    />
    <DepositList />
  </div>
);

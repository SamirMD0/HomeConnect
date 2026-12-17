import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { UserCheck, UserPlus } from 'lucide-react-native';
import { phoneDigits } from '@shared/search-fold';
import { AppInput } from '../components/AppInput';
import { Text } from '../components/ui/text';
import { InlineError, PrimaryButton } from '../kit';
import { findByPhone, saveQuickCustomer, type QuickCustomerContext } from './quick-customer-actions';
import { MIN_PHONE_DIGITS, emptyQuickCustomer, type CustomerPick, type QuickCustomerForm as Form } from './quick-customer';

/**
 * Quick add of a customer, shared by New repair and New sale. Every staff member may
 * add one. As the phone number is typed, a customer of this branch with the same
 * number is shown and picked instead: the same number is the same customer.
 * Away from the shop the customer is queued and usable at once in the repair or sale.
 */
export function QuickCustomerForm({ context, onPicked }: { context: QuickCustomerContext; onPicked: (pick: CustomerPick) => void }) {
  const [form, setForm] = useState<Form>(emptyQuickCustomer);
  const [match, setMatch] = useState<CustomerPick | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submissionKey = useRef<string | null>(null);
  const set = (field: keyof Form) => (value: string) => setForm((current) => ({ ...current, [field]: value }));
  const digits = phoneDigits(form.phone);

  useEffect(() => {
    // Look the number up once it can be matched (the PC matches on digits too).
    setMatch(null);
    if (digits.length < MIN_PHONE_DIGITS) return;
    let live = true;
    const timer = setTimeout(() => {
      void findByPhone(context, digits).then((found) => { if (live) setMatch(found); }).catch(() => undefined);
    }, 300);
    return () => { live = false; clearTimeout(timer); };
    // The client changes identity on every render of some screens; the branch and mode are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digits, context.cloud, context.client.branchId]);

  const save = async () => {
    if (saving) return;
    setError('');
    setSaving(true);
    try {
      // One key per form: a crash or a double tap never queues the customer twice.
      if (!submissionKey.current) submissionKey.current = `customer:${(await import('expo-crypto')).randomUUID()}`;
      onPicked(await saveQuickCustomer(context, form, submissionKey.current));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not add the customer.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View className="gap-3">
      {error ? <InlineError message={error} /> : null}
      <AppInput label="Phone" required testID="quick-customer-phone" keyboardType="phone-pad" value={form.phone} editable={!saving} onChangeText={set('phone')}
        hint="A customer with this number is picked, not added twice." />
      {match ? (
        <View testID="quick-customer-match" className="gap-2 rounded-2xl border border-border bg-card p-3">
          <Text className="text-sm text-muted-foreground">{match.kind === 'queued' ? 'Already added on this phone' : 'Already a customer'}</Text>
          <Text className="font-sans-semibold text-base text-foreground" style={{ writingDirection: 'auto', textAlign: 'left' }}>{match.customerName}</Text>
          <PrimaryButton testID="quick-customer-use" label="Use this customer" icon={UserCheck} onPress={() => onPicked(match)} />
        </View>
      ) : null}
      <AppInput label="Name" required testID="quick-customer-name" value={form.name} editable={!saving} onChangeText={set('name')} />
      <AppInput label="Address" value={form.address} editable={!saving} onChangeText={set('address')} />
      <AppInput label="Notes" multiline value={form.notes} editable={!saving} onChangeText={set('notes')} />
      {match ? null : (
        <PrimaryButton testID="quick-customer-save" label={context.cloud ? 'Add customer' : 'Save customer'} icon={UserPlus} loading={saving} onPress={() => void save()} />
      )}
      {context.cloud ? (
        <Text className="text-xs text-muted-foreground">The shop PC adds the customer when this phone syncs, before the repair or sale that uses them.</Text>
      ) : null}
    </View>
  );
}

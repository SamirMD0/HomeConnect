import { useRef, useState } from 'react';
import { View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { AppInput } from '../components/AppInput';
import { ChoiceChips } from '../funds/FundsParts';
import { BottomSheet, InlineError, PrimaryButton } from '../kit';
import { useLookup } from '../lookup/useLookup';
import { englishMessage } from '../stock/stock-logic';
import { createWarehouse, updateWarehouse, type Warehouse } from '../stock/warehouse-api';
import { warehousePayload, type WarehouseDraft } from './warehouse-form-model';

/** Admin on the shop Wi-Fi: a direct write to the PC. What was typed stays after an error. */
export function WarehouseForm({ warehouse, onClose }: { warehouse: Warehouse | null; onClose: () => void }) {
  const { client, scope } = useLookup(),
    queryClient = useQueryClient();
  const [draft, setDraft] = useState<WarehouseDraft>({
    name: warehouse?.name ?? '', contact: warehouse?.contact ?? '', phone: warehouse?.phone ?? '',
    capacity: warehouse?.capacity ? String(warehouse.capacity) : '', isActive: warehouse?.isActive ?? true,
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const patch = (value: Partial<WarehouseDraft>) => setDraft((current) => ({ ...current, ...value }));

  const save = async () => {
    if (busy.current) return;
    setError('');
    let payload;
    try {
      payload = warehousePayload(draft);
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    busy.current = true;
    setSaving(true);
    try {
      await (warehouse ? updateWarehouse(client, warehouse.id, payload, warehouse.branchId) : createWarehouse(client, payload, scope.branchId));
      void queryClient.invalidateQueries();
      onClose();
    } catch (failure) {
      setError(englishMessage(failure instanceof Error ? failure.message : 'Could not save the warehouse.'));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  return (
    <BottomSheet title={warehouse ? 'Edit warehouse' : 'New warehouse'} visible onClose={onClose}>
      <View className="gap-3 pb-4">
        <AppInput label="Name" value={draft.name} onChangeText={(name) => patch({ name })} maxLength={120} />
        <AppInput label="Contact" value={draft.contact} onChangeText={(contact) => patch({ contact })} maxLength={120} />
        <AppInput label="Phone" value={draft.phone} onChangeText={(phone) => patch({ phone })} maxLength={40} keyboardType="phone-pad" />
        <AppInput label="Capacity (pieces)" value={draft.capacity} onChangeText={(capacity) => patch({ capacity })} keyboardType="number-pad" />
        {warehouse ? (
          <ChoiceChips label="Status" value={draft.isActive ? 'on' : 'off'} onChange={(value) => patch({ isActive: value === 'on' })}
            options={[{ value: 'on', label: 'Active' }, { value: 'off', label: 'Switched off' }]} />
        ) : null}
        {error ? <InlineError message={error} /> : null}
        <View className="flex-row">
          <PrimaryButton testID="warehouse-save" label="Save" loading={saving} onPress={() => void save()} />
        </View>
      </View>
    </BottomSheet>
  );
}

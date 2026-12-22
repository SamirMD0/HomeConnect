import React, { useState } from 'react';
import { Button, FormField, Input, Modal, Select } from '../../components/ui';
import type { Branch } from '../branches/branches';
import {
  accountsApi,
  apiErrorMessage,
  ROLE_LABELS,
  type Account,
  type AccountRole,
  type IssuedCode,
} from './accounts';

interface Props {
  /** Absent when adding. */
  account?: Account;
  branches: Branch[];
  onClose: () => void;
  onSaved: (result: { issued?: IssuedCode; account: Account }) => void;
}

export const AccountDialog: React.FC<Props> = ({ account, branches, onClose, onSaved }) => {
  const granted = account?.branches.map((branch) => branch.id) ?? [];
  // A closed branch is offered only to someone who already holds it.
  const choices = branches.filter((branch) => branch.isActive || granted.includes(branch.id));
  const [fullName, setFullName] = useState(account?.fullName ?? '');
  const [username, setUsername] = useState(account?.username ?? '');
  const [role, setRole] = useState<AccountRole>(account?.role ?? 'EMPLOYEE');
  const [picked, setPicked] = useState<string[] | null>(
    account && account.role !== 'ADMIN' ? granted : null
  );
  // With a single branch there is nothing to choose, so it starts ticked.
  const selected = picked ?? (choices.length === 1 ? [choices[0].id] : []);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (role !== 'ADMIN' && !selected.length) {
      setError('Choose at least one branch.');
      return;
    }
    setError(null);
    setSaving(true);
    const input = { fullName: fullName.trim(), role, branchIds: role === 'ADMIN' ? [] : selected };
    try {
      if (account) {
        onSaved({
          account: await accountsApi.update(account.id, {
            fullName: input.fullName,
            role,
            ...(role === 'ADMIN' ? {} : { branchIds: selected }),
          }),
        });
      } else {
        const issued = await accountsApi.create({ ...input, username: username.trim() });
        onSaved({ issued, account: issued.user });
      }
    } catch (cause) {
      setError(apiErrorMessage(cause, 'The account could not be saved.'));
      setSaving(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title={account ? 'Edit account' : 'Add account'}>
      <form
        onSubmit={submit}
        className="space-y-4"
        aria-label={account ? 'Edit account' : 'Add account'}
      >
        <FormField label="Name" required>
          {(field) => (
            <Input
              {...field}
              required
              minLength={2}
              maxLength={200}
              userText
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
            />
          )}
        </FormField>
        <FormField label="Username" required={!account}>
          {(field) => (
            <Input
              {...field}
              required
              minLength={3}
              maxLength={200}
              disabled={!!account}
              autoComplete="off"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          )}
        </FormField>
        <FormField label="Role">
          {(field) => (
            <Select
              {...field}
              value={role}
              onChange={(e) => setRole(e.target.value as AccountRole)}
            >
              {Object.entries(ROLE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        {role === 'ADMIN' ? (
          <p className="text-sm text-slate-600">Admins work in every branch.</p>
        ) : (
          <fieldset>
            <legend className="text-sm font-semibold text-slate-800">Branches</legend>
            {choices.map((branch) => (
              <label
                key={branch.id}
                className="mt-2 flex items-center gap-2 text-sm text-slate-700"
              >
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded"
                  checked={selected.includes(branch.id)}
                  onChange={() =>
                    setPicked(
                      selected.includes(branch.id)
                        ? selected.filter((id) => id !== branch.id)
                        : [...selected, branch.id]
                    )
                  }
                />
                {branch.name}
                {!branch.isActive && <span className="text-slate-500">(closed)</span>}
              </label>
            ))}
          </fieldset>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" isLoading={saving}>
            {account ? 'Save' : 'Add account'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

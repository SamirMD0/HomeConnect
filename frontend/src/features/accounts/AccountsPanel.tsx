import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, MinusCircle } from 'lucide-react';
import { Badge, Button, Card, FormField, Input, SkeletonTable } from '../../components/ui';
import { ConfirmPopup } from '../../components/ui/ConfirmPopup';
import { useAuth } from '../../hooks/useAuth';
import { api } from '../../services/api';
import { useBranches } from '../branches/branches';
import {
  accountsApi,
  apiErrorMessage,
  ROLE_LABELS,
  useAccounts,
  useRefreshAccounts,
  type Account,
  type AccountChanges,
  type IssuedCode,
} from './accounts';
import { AccountDialog } from './AccountDialog';
import { CodeDialog } from './CodeDialog';

const STATUS = {
  WAITING: { tone: 'warning', icon: Clock, label: 'Waiting for first sign-in' },
  ACTIVE: { tone: 'success', icon: CheckCircle2, label: 'Active' },
  DEACTIVATED: { tone: 'neutral', icon: MinusCircle, label: 'Deactivated' },
} as const;

const CODE_NOTES = {
  NONE: null,
  PENDING: 'Code not used yet',
  EXPIRED: 'Code expired. Make a new one.',
  CANCELLED: 'Code cancelled after wrong tries. Make a new one.',
} as const;

interface Question {
  title: string;
  message: string;
  run: () => void;
}

export const AccountsPanel: React.FC = () => {
  const { user, updateUser } = useAuth();
  const accounts = useAccounts();
  const branches = useBranches();
  const refresh = useRefreshAccounts();
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState<{ account?: Account } | null>(null);
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** After a change to your own account, the menu must show the rights you have now. */
  const afterChange = async (id: string) => {
    if (id === user?.id) {
      const me = (await api.get('/auth/me')).data.data;
      updateUser({
        fullName: me.fullName,
        role: me.role,
        isSuperAdmin: me.isSuperAdmin,
        needsSuperAdmin: me.needsSuperAdmin,
      });
    }
    await refresh();
  };
  const change = async (account: Account, changes: AccountChanges) => {
    setError(null);
    try {
      await accountsApi.update(account.id, changes);
      await afterChange(account.id);
    } catch (cause) {
      setError(apiErrorMessage(cause, 'The account could not be changed.'));
    }
  };
  const resetAccess = async (account: Account) => {
    setError(null);
    try {
      setIssued(await accountsApi.issueCode(account.id));
      await refresh();
    } catch (cause) {
      setError(apiErrorMessage(cause, 'A code could not be made.'));
    }
  };

  const term = search.trim().toLowerCase();
  const rows = (accounts.data ?? []).filter((account) =>
    `${account.fullName} ${account.username}`.toLowerCase().includes(term)
  );
  const superAdmins = (accounts.data ?? []).filter(
    (account) => account.isSuperAdmin && account.isActive
  ).length;

  return (
    <Card>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <FormField label="Search" className="w-full max-w-xs">
          {(field) => (
            <Input
              {...field}
              userText
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          )}
        </FormField>
        <Button onClick={() => setDialog({})} disabled={!branches.data}>
          Add account
        </Button>
      </div>

      {superAdmins === 1 && (
        <p className="mt-4 rounded-lg border border-slate-200 bg-brand-50 px-3 py-2 text-sm text-slate-700">
          There is only one super admin. Name a second one, because nobody else can reset their
          access.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {error}
        </p>
      )}
      {accounts.isLoading && (
        <div className="mt-4">
          <SkeletonTable />
        </div>
      )}
      {accounts.isError && (
        <p role="alert" className="mt-4 text-sm text-red-700">
          Accounts could not be loaded.{' '}
          <Button variant="link" onClick={() => accounts.refetch()}>
            Try again
          </Button>
        </p>
      )}

      {accounts.data && (
        <div className="mt-4 overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b font-semibold text-slate-700">
              <tr>
                <th className="py-2 pr-4">Name</th>
                <th className="py-2 pr-4">Username</th>
                <th className="py-2 pr-4">Role</th>
                <th className="py-2 pr-4">Branches</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((account) => {
                const status = STATUS[account.status];
                const Icon = status.icon;
                const self = account.id === user?.id;
                const note = account.isActive ? CODE_NOTES[account.codeState] : null;
                return (
                  <tr
                    key={account.id}
                    data-account={account.username}
                    className="border-b border-slate-100 align-top"
                  >
                    <td className="py-2 pr-4 font-medium" dir="auto">
                      {account.fullName}
                    </td>
                    <td className="py-2 pr-4" dir="auto">
                      {account.username}
                    </td>
                    <td className="py-2 pr-4">
                      {ROLE_LABELS[account.role]}
                      {account.isSuperAdmin && (
                        <Badge tone="brand" className="ml-2">
                          Super admin
                        </Badge>
                      )}
                    </td>
                    <td className="py-2 pr-4">
                      {account.role === 'ADMIN'
                        ? 'All'
                        : account.branches.map((branch) => branch.name).join(', ') || '—'}
                    </td>
                    <td className="py-2 pr-4">
                      <Badge tone={status.tone} icon={<Icon />}>
                        {status.label}
                      </Badge>
                      {note && (
                        <p className="mt-1 flex items-center gap-1 text-xs text-slate-600">
                          {account.codeState !== 'PENDING' && (
                            <AlertTriangle
                              className="h-3.5 w-3.5 text-amber-700"
                              aria-hidden="true"
                            />
                          )}
                          {note}
                        </p>
                      )}
                    </td>
                    <td className="space-x-3 whitespace-nowrap py-2 text-right">
                      <Button variant="link" size="sm" onClick={() => setDialog({ account })}>
                        Edit
                      </Button>
                      {account.isActive && (
                        <Button variant="link" size="sm" onClick={() => resetAccess(account)}>
                          Reset access
                        </Button>
                      )}
                      {account.role === 'ADMIN' && account.isActive && (
                        <Button
                          variant="link"
                          size="sm"
                          // The last super admin keeps the flag; the server refuses too.
                          disabled={account.isSuperAdmin && superAdmins <= 1}
                          onClick={() =>
                            setQuestion({
                              title: account.isSuperAdmin
                                ? 'Remove super admin'
                                : 'Make super admin',
                              message: account.isSuperAdmin
                                ? `${account.fullName} will no longer manage accounts.`
                                : `${account.fullName} will be able to manage every account.`,
                              run: () => change(account, { isSuperAdmin: !account.isSuperAdmin }),
                            })
                          }
                        >
                          {account.isSuperAdmin ? 'Remove super admin' : 'Make super admin'}
                        </Button>
                      )}
                      {!self && (
                        <Button
                          variant="link"
                          size="sm"
                          onClick={() =>
                            account.isActive
                              ? setQuestion({
                                  title: 'Deactivate account',
                                  message: `${account.fullName} will be signed out and cannot sign in.`,
                                  run: () => change(account, { isActive: false }),
                                })
                              : change(account, { isActive: true })
                          }
                        >
                          {account.isActive ? 'Deactivate' : 'Activate'}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && <p className="py-4 text-sm text-slate-600">No accounts match.</p>}
        </div>
      )}

      {dialog && (
        <AccountDialog
          account={dialog.account}
          branches={branches.data ?? []}
          onClose={() => setDialog(null)}
          onSaved={(result) => {
            setDialog(null);
            if (result.issued) setIssued(result.issued);
            void afterChange(result.account.id);
          }}
        />
      )}
      {issued && <CodeDialog issued={issued} onClose={() => setIssued(null)} />}
      {question && (
        <ConfirmPopup
          title={question.title}
          message={question.message}
          onCancel={() => setQuestion(null)}
          onConfirm={() => {
            setQuestion(null);
            question.run();
          }}
        />
      )}
    </Card>
  );
};

import React, { useEffect, useState } from 'react';
import { Button, Card } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { api } from '../../services/api';
import { apiErrorMessage } from './accounts';

interface Candidate {
  id: string;
  username: string;
  fullName: string;
}

/** Shown to admins once, after sign-in, while the shop has no super admin. */
export const ChooseSuperAdmin: React.FC = () => {
  const { user, updateUser } = useAuth();
  const [admins, setAdmins] = useState<Candidate[]>([]);
  const [chosen, setChosen] = useState(user?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  /** Someone else may have chosen already: then this screen is finished. */
  const recheck = async () => {
    const me = (await api.get('/auth/me')).data.data;
    updateUser({ isSuperAdmin: me.isSuperAdmin, needsSuperAdmin: me.needsSuperAdmin });
  };
  const failed = async (cause: unknown) => {
    setSaving(false);
    setError(apiErrorMessage(cause, 'That did not work. Try again.'));
    await recheck().catch(() => undefined);
  };

  useEffect(() => {
    api.get('/auth/super-admin').then((response) => setAdmins(response.data.data), failed);
    // Loaded once when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.post('/auth/super-admin', { userId: chosen });
      await recheck();
    } catch (cause) {
      await failed(cause);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
      <Card className="w-full max-w-md">
        <h1 className="text-xl font-bold text-slate-900">Choose the super admin</h1>
        <p className="mt-1 text-sm text-slate-600">
          The super admin creates accounts and resets access for everyone. This is asked once.
        </p>
        <form onSubmit={save} className="mt-4">
          {admins.map((admin) => (
            <label
              key={admin.id}
              className="mt-2 flex items-center gap-3 rounded-lg border border-slate-200 p-3 text-sm"
            >
              <input
                type="radio"
                name="super-admin"
                checked={chosen === admin.id}
                onChange={() => setChosen(admin.id)}
              />
              <span className="font-medium" dir="auto">
                {admin.fullName}
              </span>
              <span className="text-slate-500" dir="auto">
                {admin.username}
              </span>
              {admin.id === user?.id && <span className="ml-auto text-slate-500">You</span>}
            </label>
          ))}
          {error && (
            <p role="alert" className="mt-3 text-sm text-red-700">
              {error}
            </p>
          )}
          <Button
            type="submit"
            className="mt-4 w-full"
            isLoading={saving}
            disabled={!admins.length}
          >
            Confirm super admin
          </Button>
        </form>
      </Card>
    </div>
  );
};

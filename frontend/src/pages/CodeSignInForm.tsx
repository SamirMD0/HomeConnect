import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, FormField, Input } from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { api } from '../services/api';

/** First sign-in, or a forgotten password: the one-time code from the super admin. */
export const CodeSignInForm: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ username: '', code: '', newPassword: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const bind = (name: keyof typeof form) => ({
    value: form[name],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      setForm({ ...form, [name]: event.target.value }),
  });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (form.newPassword.length < 8) return setError('Password must be at least 8 characters.');
    if (form.newPassword !== form.confirm) return setError("Passwords don't match.");
    setError(null);
    setSaving(true);
    try {
      const response = await api.post('/auth/activate', {
        username: form.username.trim(),
        code: form.code,
        newPassword: form.newPassword,
      });
      const { user, accessToken } = response.data.data;
      login(user, accessToken);
      navigate('/');
    } catch (cause: any) {
      setError(cause.response?.data?.error?.message || 'That did not work. Try again.');
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-8 space-y-4" aria-label="Use a code">
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          {error}
        </p>
      )}
      <FormField label="Username" required>
        {(field) => <Input {...field} required autoComplete="username" {...bind('username')} />}
      </FormField>
      <FormField label="Code" required hint="The 8 characters from your super admin">
        {(field) => (
          <Input
            {...field}
            required
            autoComplete="one-time-code"
            className="font-mono uppercase tracking-widest"
            {...bind('code')}
          />
        )}
      </FormField>
      <FormField label="New password" required hint="At least 8 characters">
        {(field) => (
          <Input
            {...field}
            required
            type="password"
            autoComplete="new-password"
            {...bind('newPassword')}
          />
        )}
      </FormField>
      <FormField label="Confirm password" required>
        {(field) => (
          <Input
            {...field}
            required
            type="password"
            autoComplete="new-password"
            {...bind('confirm')}
          />
        )}
      </FormField>
      <Button type="submit" className="w-full" isLoading={saving}>
        Set password and sign in
      </Button>
      <Button type="button" variant="link" className="w-full" onClick={onBack}>
        Back to sign in
      </Button>
    </form>
  );
};

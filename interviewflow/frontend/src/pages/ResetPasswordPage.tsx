import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { authApi } from '../api/auth';
import { ApiError } from '../api/client';
import { Alert } from '../components/Alert';
import { AuthLayout } from '../components/AuthLayout';

export default function ResetPasswordPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [token, setToken] = useState(() => searchParams.get('token') ?? '');

  // Clear the raw token from the address bar/history while keeping it in component state.
  useEffect(() => {
    if (searchParams.has('token')) {
      const next = new URLSearchParams(searchParams);
      next.delete('token');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);
  const [newPassword, setNewPassword] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setFieldErrors({});

    const localErrors: Record<string, string> = {};
    if (!token.trim()) localErrors.token = 'Reset token is required';
    if (newPassword.length < 8) localErrors.newPassword = 'Password must be at least 8 characters';
    if (new TextEncoder().encode(newPassword).length > 72) {
      localErrors.newPassword = 'Password must not exceed 72 UTF-8 bytes';
    }
    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      return;
    }

    setSubmitting(true);
    try {
      const res = await authApi.resetPassword({
        token: token.trim(),
        newPassword,
      });
      setMessage(res.message || 'Password has been reset successfully.');
      setToken('');
      setNewPassword('');
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        const mapped: Record<string, string> = {};
        for (const issue of err.errors) {
          if (issue.field) mapped[issue.field] = issue.message;
        }
        setFieldErrors(mapped);
      } else {
        setError('Unable to reach the server. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="Enter your reset token and choose a new password"
      footer={
        <Link to="/login" className="font-medium text-indigo-600 hover:text-indigo-500">
          Back to sign in
        </Link>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        {message && (
          <Alert variant="success">
            {message}{' '}
            <Link to="/login" className="font-semibold underline">
              Sign in now
            </Link>
            .
          </Alert>
        )}
        {error && <Alert variant="error">{error}</Alert>}

        <div>
          <label htmlFor="token" className="block text-sm font-medium text-slate-700">
            Reset token
          </label>
          <input
            id="token"
            type="text"
            required
            value={token}
            onChange={(e) => setToken(e.target.value)}
            className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            placeholder="Paste your reset token"
          />
          {fieldErrors.token && (
            <p className="mt-1.5 text-xs text-red-600">{fieldErrors.token}</p>
          )}
        </div>

        <div>
          <label htmlFor="newPassword" className="block text-sm font-medium text-slate-700">
            New password
          </label>
          <input
            id="newPassword"
            type="password"
            autoComplete="new-password"
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            placeholder="Minimum 8 characters"
          />
          {fieldErrors.newPassword && (
            <p className="mt-1.5 text-xs text-red-600">{fieldErrors.newPassword}</p>
          )}
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="flex w-full items-center justify-center rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? 'Resetting password...' : 'Reset password'}
        </button>
      </form>
    </AuthLayout>
  );
}

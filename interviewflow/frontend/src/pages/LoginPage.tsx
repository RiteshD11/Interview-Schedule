import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Alert } from '../components/Alert';
import { AuthLayout } from '../components/AuthLayout';
import type { UserRole } from '../types/api';

interface LocationState {
  from?: {
    pathname?: string;
    search?: string;
  };
}

const getSafeRedirect = (role: UserRole, state: LocationState | null): string => {
  const defaultPath = role === 'ADMIN' ? '/admin' : '/candidate';
  const targetPath = state?.from?.pathname;
  if (!targetPath) return defaultPath;

  const allowedPrefix = role === 'ADMIN' ? '/admin' : '/candidate';
  if (targetPath === allowedPrefix || targetPath.startsWith(`${allowedPrefix}/`)) {
    return `${targetPath}${state?.from?.search ?? ''}`;
  }
  return defaultPath;
};

export default function LoginPage() {
  const { login, sessionExpired, clearSessionExpired } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    clearSessionExpired();

    if (!email.trim()) {
      setFieldErrors({ email: 'Email is required' });
      return;
    }
    if (!password) {
      setFieldErrors({ password: 'Password is required' });
      return;
    }

    setSubmitting(true);
    try {
      const user = await login(email.trim(), password);
      const state = location.state as LocationState | null;
      navigate(getSafeRedirect(user.role, state), { replace: true });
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
      title="Sign in to your account"
      subtitle="Enter your email and password to continue"
      footer={
        <>
          New to InterviewFlow?{' '}
          <Link to="/register" className="font-medium text-indigo-600 hover:text-indigo-500">
            Create a candidate account
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        {sessionExpired && (
          <Alert variant="info">Your session has expired. Please sign in again.</Alert>
        )}
        {error && <Alert variant="error">{error}</Alert>}

        <div>
          <label htmlFor="email" className="block text-sm font-medium text-slate-700">
            Email address
          </label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            placeholder="you@example.com"
          />
          {fieldErrors.email && (
            <p className="mt-1.5 text-xs text-red-600">{fieldErrors.email}</p>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="password" className="block text-sm font-medium text-slate-700">
              Password
            </label>
            <Link
              to="/forgot-password"
              className="text-xs font-medium text-indigo-600 hover:text-indigo-500"
            >
              Forgot password?
            </Link>
          </div>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            placeholder="••••••••"
          />
          {fieldErrors.password && (
            <p className="mt-1.5 text-xs text-red-600">{fieldErrors.password}</p>
          )}
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="flex w-full items-center justify-center rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? 'Signing in...' : 'Sign in'}
        </button>
      </form>
    </AuthLayout>
  );
}

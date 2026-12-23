import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';

export default function AccessDeniedPage() {
  const { user } = useAuth();
  const homePath = user?.role === 'ADMIN' ? '/admin' : user?.role === 'CANDIDATE' ? '/candidate' : '/login';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center px-4 text-center">
      <div className="max-w-md rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <p className="text-sm font-semibold uppercase tracking-wide text-red-600">403 Forbidden</p>
        <h1 className="mt-2 text-2xl font-bold text-slate-900">Access denied</h1>
        <p className="mt-3 text-sm text-slate-600">
          You do not have permission to view this page with your current account role.
        </p>
        <Link
          to={homePath}
          className="mt-6 inline-flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
        >
          Go to your dashboard
        </Link>
      </div>
    </div>
  );
}

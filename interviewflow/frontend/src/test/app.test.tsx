import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apiRequest,
  clearStoredAuth,
  setUnauthorizedHandler,
  storageKeys,
} from '../api/client';
import { AuthProvider } from '../auth/AuthContext';
import AdminDashboardPage from '../pages/AdminDashboardPage';
import CandidateDashboardPage from '../pages/CandidateDashboardPage';
import ResetPasswordPage from '../pages/ResetPasswordPage';
import { ProtectedRoute } from '../routes/ProtectedRoute';

const makeJsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const LocationDisplay = () => {
  const loc = useLocation();
  return <div data-testid="location">{`${loc.pathname}${loc.search}`}</div>;
};

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  setUnauthorizedHandler(null);
});

describe('Protected routes & RBAC', () => {
  it('redirects unauthenticated users to /login', () => {
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/candidate']}>
          <Routes>
            <Route path="/login" element={<div>Login Screen</div>} />
            <Route element={<ProtectedRoute allowedRoles={['CANDIDATE']} />}>
              <Route path="/candidate" element={<div>Candidate Screen</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    expect(screen.getByText('Login Screen')).toBeInTheDocument();
  });

  it('shows Access denied when a CANDIDATE tries to access /admin', () => {
    localStorage.setItem(storageKeys.token, 'fake-token');
    localStorage.setItem(
      storageKeys.user,
      JSON.stringify({ id: 'u1', name: 'Cand', email: 'c@example.com', role: 'CANDIDATE' }),
    );

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/admin']}>
          <Routes>
            <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
              <Route path="/admin" element={<div>Admin Screen</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    expect(screen.getByText('Access denied')).toBeInTheDocument();
    expect(screen.queryByText('Admin Screen')).not.toBeInTheDocument();
  });
});

describe('API client 401 handling', () => {
  it('clears localStorage and invokes unauthorized handler on 401', async () => {
    localStorage.setItem(storageKeys.token, 'expired-token');
    localStorage.setItem(storageKeys.user, JSON.stringify({ id: 'u1', role: 'CANDIDATE' }));

    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeJsonResponse(401, { status: 'error', message: 'Invalid or expired token' }),
    );

    await expect(apiRequest('/api/candidate/profile')).rejects.toThrow('Invalid or expired token');
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(storageKeys.token)).toBeNull();
    expect(localStorage.getItem(storageKeys.user)).toBeNull();
    clearStoredAuth();
  });
});

describe('ResetPasswordPage URL token hygiene', () => {
  it('reads token query param into input state and removes it from the URL', async () => {
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/reset-password?token=abc123secret']}>
          <LocationDisplay />
          <Routes>
            <Route path="/reset-password" element={<ResetPasswordPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    const tokenInput = screen.getByLabelText(/reset token/i) as HTMLInputElement;
    expect(tokenInput.value).toBe('abc123secret');

    await waitFor(() => {
      expect(screen.getByTestId('location').textContent).toBe('/reset-password');
    });
  });
});

describe('CandidateDashboardPage', () => {
  it('loads data and displays 409 conflict message cleanly when booking fails', async () => {
    const user = userEvent.setup();
    localStorage.setItem(storageKeys.token, 'cand-token');
    localStorage.setItem(
      storageKeys.user,
      JSON.stringify({ id: 'c1', name: 'Alice Candidate', email: 'alice@example.com', role: 'CANDIDATE' }),
    );

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/candidate/profile')) {
        return makeJsonResponse(200, {
          status: 'success',
          data: {
            profile: { id: 'c1', name: 'Alice Candidate', email: 'alice@example.com', role: 'CANDIDATE' },
          },
        });
      }
      if (url.includes('/api/candidate/slots')) {
        return makeJsonResponse(200, {
          status: 'success',
          data: {
            slots: [
              {
                id: '11111111-1111-4111-8111-111111111111',
                interviewerId: 'i1',
                startTime: '2027-07-01T10:00:00.000Z',
                endTime: '2027-07-01T11:00:00.000Z',
                status: 'AVAILABLE',
                interviewer: { id: 'i1', name: 'Interviewer Pat' },
              },
            ],
          },
        });
      }
      if (url.endsWith('/api/candidate/bookings') && init?.method === 'POST') {
        return makeJsonResponse(409, {
          status: 'error',
          message: 'Interview slot is already booked',
        });
      }
      if (url.endsWith('/api/candidate/bookings')) {
        return makeJsonResponse(200, { status: 'success', data: { bookings: [] } });
      }
      return makeJsonResponse(404, { status: 'error', message: 'Not found' });
    });

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/candidate']}>
          <CandidateDashboardPage />
        </MemoryRouter>
      </AuthProvider>,
    );

    expect(await screen.findByText('Interviewer Pat')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /book slot/i }));

    expect(await screen.findByText('Interview slot is already booked')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalled();
  });
});

describe('AdminDashboardPage', () => {
  it('validates interviewer form and slot time range inline', async () => {
    const user = userEvent.setup();
    localStorage.setItem(storageKeys.token, 'admin-token');
    localStorage.setItem(
      storageKeys.user,
      JSON.stringify({ id: 'a1', name: 'Admin User', email: 'admin@example.com', role: 'ADMIN' }),
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/admin/dashboard')) {
        return makeJsonResponse(200, {
          status: 'success',
          data: { message: 'ok', user: { id: 'a1', role: 'ADMIN' } },
        });
      }
      if (url.endsWith('/api/admin/interviewers')) {
        return makeJsonResponse(200, {
          status: 'success',
          data: {
            interviewers: [
              {
                id: 'i1',
                name: 'Jane Doe',
                email: 'jane@example.com',
                createdAt: '2027-01-01T00:00:00.000Z',
                updatedAt: '2027-01-01T00:00:00.000Z',
                _count: { slots: 0 },
              },
            ],
          },
        });
      }
      if (url.includes('/api/admin/slots')) {
        return makeJsonResponse(200, { status: 'success', data: { slots: [] } });
      }
      return makeJsonResponse(404, { status: 'error', message: 'Not found' });
    });

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/admin']}>
          <AdminDashboardPage />
        </MemoryRouter>
      </AuthProvider>,
    );

    expect(await screen.findByText('jane@example.com')).toBeInTheDocument();

    // Submit empty interviewer name -> inline error
    await user.click(screen.getByRole('button', { name: /add interviewer/i }));
    expect(screen.getByText(/interviewer name must be at least 2 characters/i)).toBeInTheDocument();

    // Submit slot with end <= start -> inline error
    await user.selectOptions(screen.getAllByLabelText(/^interviewer$/i)[0], 'i1');
    await user.type(screen.getByLabelText(/start time/i), '2027-07-01T12:00');
    await user.type(screen.getByLabelText(/end time/i), '2027-07-01T11:00');
    await user.click(screen.getByRole('button', { name: /create slot/i }));
    expect(screen.getByText(/end time must be after start time/i)).toBeInTheDocument();
  });
});

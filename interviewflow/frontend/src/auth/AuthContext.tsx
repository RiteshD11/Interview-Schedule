import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { authApi } from '../api/auth';
import { clearStoredAuth, setUnauthorizedHandler, storageKeys } from '../api/client';
import type { User } from '../types/api';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  sessionExpired: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (name: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  clearSessionExpired: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const readStoredSession = (): { token: string | null; user: User | null } => {
  try {
    const token = localStorage.getItem(storageKeys.token);
    const rawUser = localStorage.getItem(storageKeys.user);
    if (!token || !rawUser) {
      return { token: null, user: null };
    }
    const parsedUser = JSON.parse(rawUser) as User;
    if (!parsedUser?.id || !parsedUser?.role) {
      clearStoredAuth();
      return { token: null, user: null };
    }
    return { token, user: parsedUser };
  } catch {
    clearStoredAuth();
    return { token: null, user: null };
  }
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const initial = useMemo(() => readStoredSession(), []);
  const [token, setToken] = useState<string | null>(initial.token);
  const [user, setUser] = useState<User | null>(initial.user);
  const [sessionExpired, setSessionExpired] = useState(false);

  const clearSession = useCallback((expired = false) => {
    clearStoredAuth();
    setToken(null);
    setUser(null);
    setSessionExpired(expired);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession(true);
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [clearSession]);

  const login = useCallback(async (email: string, password: string): Promise<User> => {
    const res = await authApi.login({ email, password });
    const nextToken = res.data?.token;
    const nextUser = res.data?.user;
    if (!nextToken || !nextUser) {
      throw new Error('Unexpected login response from server.');
    }

    localStorage.setItem(storageKeys.token, nextToken);
    localStorage.setItem(storageKeys.user, JSON.stringify(nextUser));
    setToken(nextToken);
    setUser(nextUser);
    setSessionExpired(false);
    return nextUser;
  }, []);

  const register = useCallback(async (name: string, email: string, password: string): Promise<void> => {
    await authApi.register({ name, email, password });
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    try {
      if (token) {
        await authApi.logout();
      }
    } catch {
      // Always clear local auth state even if the token is already expired or revoked.
    } finally {
      clearSession(false);
    }
  }, [token, clearSession]);

  const clearSessionExpired = useCallback(() => {
    setSessionExpired(false);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      isAuthenticated: Boolean(token && user),
      sessionExpired,
      login,
      register,
      logout,
      clearSessionExpired,
    }),
    [user, token, sessionExpired, login, register, logout, clearSessionExpired],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}

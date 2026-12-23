import type { User } from '../types/api';
import { apiRequest } from './client';

export interface LoginPayload {
  email: string;
  password: string;
}

export interface RegisterPayload {
  name: string;
  email: string;
  password: string;
}

export interface ResetPasswordPayload {
  token: string;
  newPassword: string;
}

export const authApi = {
  register: (payload: RegisterPayload) =>
    apiRequest<{ user: User }>('/api/auth/register', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    }),

  login: (payload: LoginPayload) =>
    apiRequest<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: payload,
      skipAuth: true,
      handleUnauthorized: false,
    }),

  logout: () =>
    apiRequest('/api/auth/logout', {
      method: 'POST',
      handleUnauthorized: false,
    }),

  forgotPassword: (email: string) =>
    apiRequest('/api/auth/forgot-password', {
      method: 'POST',
      body: { email },
      skipAuth: true,
    }),

  resetPassword: (payload: ResetPasswordPayload) =>
    apiRequest('/api/auth/reset-password', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    }),
};

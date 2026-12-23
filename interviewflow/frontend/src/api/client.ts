import type { ApiErrorResponse, ApiSuccessResponse, ValidationIssue } from '../types/api';

const TOKEN_STORAGE_KEY = 'interviewflow_access_token';
const USER_STORAGE_KEY = 'interviewflow_user';

export const getApiBaseUrl = (): string => {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  // Empty string uses Vite's dev proxy (/api -> http://localhost:5000) when unset.
  return '';
};

export class ApiError extends Error {
  public readonly status: number;
  public readonly errors: ValidationIssue[];

  constructor(status: number, message: string, errors: ValidationIssue[] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
  }
}

let unauthorizedHandler: (() => void) | null = null;

export const setUnauthorizedHandler = (handler: (() => void) | null): void => {
  unauthorizedHandler = handler;
};

export const getStoredToken = (): string | null => {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
};

export const clearStoredAuth = (): void => {
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
  } catch {
    // Ignore storage access errors.
  }
};

export const storageKeys = {
  token: TOKEN_STORAGE_KEY,
  user: USER_STORAGE_KEY,
};

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  skipAuth?: boolean;
  handleUnauthorized?: boolean;
}

export async function apiRequest<T = undefined>(
  path: string,
  options: RequestOptions = {},
): Promise<ApiSuccessResponse<T>> {
  const {
    method = 'GET',
    body,
    skipAuth = false,
    handleUnauthorized = true,
  } = options;

  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (!skipAuth) {
    const token = getStoredToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const errPayload = (payload ?? {}) as Partial<ApiErrorResponse>;
    const fallbackMessage =
      response.status === 401
        ? 'Invalid credentials or session expired.'
        : response.status === 403
          ? 'You do not have permission to perform this action.'
          : response.status === 409
            ? 'A conflict occurred with the current resource state.'
            : response.status === 429
              ? 'Too many requests. Please try again later.'
              : 'Request failed. Please try again.';

    if (response.status === 401 && handleUnauthorized && !skipAuth) {
      clearStoredAuth();
      unauthorizedHandler?.();
    }

    throw new ApiError(
      response.status,
      errPayload.message || fallbackMessage,
      Array.isArray(errPayload.errors) ? errPayload.errors : [],
    );
  }

  return (payload ?? { status: 'success' }) as ApiSuccessResponse<T>;
}

export type UserRole = 'ADMIN' | 'CANDIDATE';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt?: string;
  updatedAt?: string;
}

export interface ValidationIssue {
  field: string;
  message: string;
}

export interface ApiSuccessResponse<T = undefined> {
  status: 'success';
  message?: string;
  data?: T;
}

export interface ApiErrorResponse {
  status: 'error';
  message: string;
  errors?: ValidationIssue[];
}

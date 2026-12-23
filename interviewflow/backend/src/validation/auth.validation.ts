import { z } from 'zod';

export const MAX_PASSWORD_UTF8_BYTES = 72;

export const isWithinMaxPasswordBytes = (value: string): boolean =>
  Buffer.byteLength(value, 'utf8') <= MAX_PASSWORD_UTF8_BYTES;

const MAX_PASSWORD_BYTES_MESSAGE = `Password must not exceed ${MAX_PASSWORD_UTF8_BYTES} UTF-8 bytes`;

// Note: `role` is intentionally omitted so public registration can never set it.
// Bcrypt truncates inputs beyond 72 UTF-8 bytes, so validate byte length rather than character count.
export const registerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Name must be at least 2 characters')
    .max(100, 'Name must be at most 100 characters'),
  email: z
    .string()
    .trim()
    .email('Invalid email address')
    .max(255, 'Email must be at most 255 characters')
    .transform((value) => value.toLowerCase()),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .refine(isWithinMaxPasswordBytes, { message: MAX_PASSWORD_BYTES_MESSAGE }),
});

export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .email('Invalid email address')
    .max(255, 'Email must be at most 255 characters')
    .transform((value) => value.toLowerCase()),
  password: z
    .string()
    .min(1, 'Password is required')
    .refine(isWithinMaxPasswordBytes, { message: MAX_PASSWORD_BYTES_MESSAGE }),
});

export const forgotPasswordSchema = z.object({
  email: z
    .string()
    .trim()
    .email('Invalid email address')
    .max(255, 'Email must be at most 255 characters')
    .transform((value) => value.toLowerCase()),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(1, 'Reset token is required').max(256, 'Invalid reset token'),
  newPassword: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .refine(isWithinMaxPasswordBytes, { message: MAX_PASSWORD_BYTES_MESSAGE }),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

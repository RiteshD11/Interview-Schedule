import { z } from 'zod';

export const interviewerIdParamSchema = z.object({
  id: z.string().uuid('Invalid interviewer ID'),
});

export const createInterviewerSchema = z.object({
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
});

export const updateInterviewerSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Name must be at least 2 characters')
      .max(100, 'Name must be at most 100 characters')
      .optional(),
    email: z
      .string()
      .trim()
      .email('Invalid email address')
      .max(255, 'Email must be at most 255 characters')
      .transform((value) => value.toLowerCase())
      .optional(),
  })
  .refine((data) => data.name !== undefined || data.email !== undefined, {
    message: 'At least one field (name or email) must be provided',
  });

export type CreateInterviewerInput = z.infer<typeof createInterviewerSchema>;
export type UpdateInterviewerInput = z.infer<typeof updateInterviewerSchema>;

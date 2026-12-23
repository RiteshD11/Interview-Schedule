import { SlotStatus } from '@prisma/client';
import { z } from 'zod';

const isoUtcDateTime = z
  .string()
  .trim()
  .datetime({ offset: true, message: 'Must be a valid ISO-8601 datetime with timezone (e.g. Z)' })
  .transform((value) => new Date(value));

const dateOnlySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format')
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
  }, 'Invalid calendar date');

export const slotIdParamSchema = z.object({
  id: z.string().uuid('Invalid slot ID'),
});

export const createSlotSchema = z
  .object({
    interviewerId: z.string().uuid('Invalid interviewer ID'),
    startTime: isoUtcDateTime,
    endTime: isoUtcDateTime,
  })
  .refine((data) => data.endTime.getTime() > data.startTime.getTime(), {
    message: 'endTime must be after startTime',
    path: ['endTime'],
  });

export const updateSlotSchema = z
  .object({
    interviewerId: z.string().uuid('Invalid interviewer ID').optional(),
    startTime: isoUtcDateTime.optional(),
    endTime: isoUtcDateTime.optional(),
    status: z.nativeEnum(SlotStatus).optional(),
  })
  .refine(
    (data) =>
      data.interviewerId !== undefined ||
      data.startTime !== undefined ||
      data.endTime !== undefined ||
      data.status !== undefined,
    {
      message: 'At least one field must be provided for update',
    },
  )
  .refine(
    (data) => {
      if (data.startTime && data.endTime) {
        return data.endTime.getTime() > data.startTime.getTime();
      }
      return true;
    },
    {
      message: 'endTime must be after startTime',
      path: ['endTime'],
    },
  );

export const listSlotsQuerySchema = z.object({
  interviewerId: z.string().uuid('Invalid interviewer ID').optional(),
  date: dateOnlySchema.optional(),
  status: z.nativeEnum(SlotStatus).optional(),
});

export type CreateSlotInput = z.infer<typeof createSlotSchema>;
export type UpdateSlotInput = z.infer<typeof updateSlotSchema>;
export type ListSlotsQuery = z.infer<typeof listSlotsQuerySchema>;

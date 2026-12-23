import { z } from 'zod';

const dateOnlySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format')
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
  }, 'Invalid calendar date');

export const bookingIdParamSchema = z.object({
  id: z.string().uuid('Invalid booking ID'),
});

export const createBookingSchema = z.object({
  slotId: z.string().uuid('Invalid slot ID'),
});

export const rescheduleBookingSchema = z.object({
  newSlotId: z.string().uuid('Invalid new slot ID'),
});

export const listAvailableSlotsQuerySchema = z.object({
  date: dateOnlySchema.optional(),
  interviewerId: z.string().uuid('Invalid interviewer ID').optional(),
});

export type CreateBookingInput = z.infer<typeof createBookingSchema>;
export type RescheduleBookingInput = z.infer<typeof rescheduleBookingSchema>;
export type ListAvailableSlotsQuery = z.infer<typeof listAvailableSlotsQuerySchema>;

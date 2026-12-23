import { z } from 'zod';

export const joinWaitlistSchema = z.object({
  slotId: z.string().uuid('Invalid slot ID'),
});

export type JoinWaitlistInput = z.infer<typeof joinWaitlistSchema>;

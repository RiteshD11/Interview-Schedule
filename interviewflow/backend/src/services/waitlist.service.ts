import { BookingStatus, SlotStatus, WaitlistStatus } from '@prisma/client';
import { prisma } from '../config/prisma';
import { HttpError } from '../utils/httpError';
import { runWithDeadlockRetry } from '../utils/transaction';
import { JoinWaitlistInput } from '../validation/waitlist.validation';

export const joinWaitlist = async (candidateId: string, input: JoinWaitlistInput) => {
  return runWithDeadlockRetry(() =>
    prisma.$transaction(async (tx) => {
      // Global lock order: 1. users row (candidate), 2. interview_slots row (slot)
      const userRows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM users WHERE id = ${candidateId} FOR UPDATE
      `;

      if (userRows.length === 0) {
        throw new HttpError(404, 'Candidate not found');
      }

      const activeBooking = await tx.booking.findFirst({
        where: {
          candidateId,
          status: BookingStatus.CONFIRMED,
        },
        select: { id: true },
      });

      if (activeBooking) {
        throw new HttpError(409, 'Candidate already has an active confirmed booking');
      }

      const slotRows = await tx.$queryRaw<Array<{ id: string; status: SlotStatus }>>`
        SELECT id, status FROM interview_slots WHERE id = ${input.slotId} FOR UPDATE
      `;

      if (slotRows.length === 0) {
        throw new HttpError(404, 'Interview slot not found');
      }

      const slot = slotRows[0];

      if (slot.status === SlotStatus.CANCELLED) {
        throw new HttpError(409, 'Cannot join waitlist for a cancelled slot');
      }

      if (slot.status !== SlotStatus.BOOKED) {
        throw new HttpError(
          409,
          'Slot is currently available; book it directly instead of joining the waitlist',
        );
      }

      const existingEntry = await tx.waitlistEntry.findFirst({
        where: {
          candidateId,
          slotId: input.slotId,
          status: WaitlistStatus.WAITING,
        },
        select: { id: true },
      });

      if (existingEntry) {
        throw new HttpError(409, 'Candidate is already on the waitlist for this slot');
      }

      return tx.waitlistEntry.create({
        data: {
          candidateId,
          slotId: input.slotId,
          status: WaitlistStatus.WAITING,
        },
        select: {
          id: true,
          candidateId: true,
          slotId: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      });
    }),
  );
};

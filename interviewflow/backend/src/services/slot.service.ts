import { BookingStatus, Prisma, SlotStatus } from '@prisma/client';
import { prisma } from '../config/prisma';
import { HttpError } from '../utils/httpError';
import { runWithDeadlockRetry } from '../utils/transaction';
import {
  CreateSlotInput,
  ListSlotsQuery,
  UpdateSlotInput,
} from '../validation/slot.validation';

const slotSelect = {
  id: true,
  interviewerId: true,
  startTime: true,
  endTime: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  interviewer: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
} satisfies Prisma.InterviewSlotSelect;

const assertValidTimeRange = (startTime: Date, endTime: Date): void => {
  if (
    Number.isNaN(startTime.getTime()) ||
    Number.isNaN(endTime.getTime()) ||
    endTime.getTime() <= startTime.getTime()
  ) {
    throw new HttpError(400, 'endTime must be after startTime');
  }
};

/**
 * Acquires pessimistic InnoDB row-level locks on the given interviewer rows in
 * deterministic sorted order to prevent deadlocks and serialize concurrent
 * overlap checks per interviewer.
 */
const lockInterviewerRows = async (
  tx: Prisma.TransactionClient,
  interviewerIds: string[],
): Promise<Set<string>> => {
  const uniqueSortedIds = [...new Set(interviewerIds)].sort();
  const lockedIds = new Set<string>();

  for (const id of uniqueSortedIds) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM interviewers WHERE id = ${id} FOR UPDATE
    `;
    if (rows.length > 0) {
      lockedIds.add(rows[0].id);
    }
  }

  return lockedIds;
};

const assertNoOverlap = async (
  tx: Prisma.TransactionClient,
  interviewerId: string,
  startTime: Date,
  endTime: Date,
  excludeSlotId?: string,
): Promise<void> => {
  // Standard half-open interval overlap check:
  // existing.startTime < requested.endTime AND existing.endTime > requested.startTime
  // Adjacent intervals (e.g. 10:00-11:00 and 11:00-12:00) do NOT overlap.
  const overlapping = await tx.interviewSlot.findFirst({
    where: {
      interviewerId,
      status: { not: SlotStatus.CANCELLED },
      startTime: { lt: endTime },
      endTime: { gt: startTime },
      ...(excludeSlotId ? { id: { not: excludeSlotId } } : {}),
    },
    select: { id: true },
  });

  if (overlapping) {
    throw new HttpError(
      409,
      'Interview slot overlaps with an existing active slot for this interviewer',
    );
  }
};

export const createSlot = async (input: CreateSlotInput) => {
  assertValidTimeRange(input.startTime, input.endTime);

  try {
    return await runWithDeadlockRetry(() =>
      prisma.$transaction(async (tx) => {
        const locked = await lockInterviewerRows(tx, [input.interviewerId]);
        if (!locked.has(input.interviewerId)) {
          throw new HttpError(404, 'Interviewer not found');
        }

        await assertNoOverlap(tx, input.interviewerId, input.startTime, input.endTime);

        return tx.interviewSlot.create({
          data: {
            interviewerId: input.interviewerId,
            startTime: input.startTime,
            endTime: input.endTime,
            status: SlotStatus.AVAILABLE,
          },
          select: slotSelect,
        });
      }),
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new HttpError(
        409,
        'An interview slot with the exact same interviewer and time range already exists',
      );
    }
    throw error;
  }
};

export const listSlots = async (query: ListSlotsQuery) => {
  const where: Prisma.InterviewSlotWhereInput = {};

  if (query.interviewerId) {
    where.interviewerId = query.interviewerId;
  }

  if (query.status) {
    where.status = query.status;
  }

  if (query.date) {
    const dayStart = new Date(`${query.date}T00:00:00.000Z`);
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
    where.startTime = {
      gte: dayStart,
      lt: dayEnd,
    };
  }

  return prisma.interviewSlot.findMany({
    where,
    select: slotSelect,
    orderBy: [{ startTime: 'asc' }, { createdAt: 'asc' }],
  });
};

export const getSlotById = async (id: string) => {
  const slot = await prisma.interviewSlot.findUnique({
    where: { id },
    select: slotSelect,
  });

  if (!slot) {
    throw new HttpError(404, 'Interview slot not found');
  }

  return slot;
};

export const updateSlot = async (id: string, input: UpdateSlotInput) => {
  try {
    return await runWithDeadlockRetry(() =>
      prisma.$transaction(async (tx) => {
        // Lock the target slot row first to read consistent current values.
        const existingRows = await tx.$queryRaw<
          Array<{
            id: string;
            interviewerId: string;
            startTime: Date;
            endTime: Date;
            status: SlotStatus;
          }>
        >`
          SELECT id, interviewerId, startTime, endTime, status
          FROM interview_slots
          WHERE id = ${id}
          FOR UPDATE
        `;

        if (existingRows.length === 0) {
          throw new HttpError(404, 'Interview slot not found');
        }

        const existing = existingRows[0];
        const nextInterviewerId = input.interviewerId ?? existing.interviewerId;
        const nextStartTime = input.startTime ?? existing.startTime;
        const nextEndTime = input.endTime ?? existing.endTime;
        const nextStatus = input.status ?? existing.status;

        assertValidTimeRange(nextStartTime, nextEndTime);

        // Enforce Invariant C: slot status must agree with active CONFIRMED booking state.
        if (input.status !== undefined && input.status !== existing.status) {
          const activeBooking = await tx.booking.findFirst({
            where: {
              slotId: id,
              status: BookingStatus.CONFIRMED,
            },
            select: { id: true },
          });

          if (activeBooking && input.status !== SlotStatus.BOOKED) {
            throw new HttpError(
              409,
              'Cannot change status of a slot with an active confirmed booking',
            );
          }

          if (!activeBooking && input.status === SlotStatus.BOOKED) {
            throw new HttpError(
              409,
              'Slot status BOOKED can only be set by a confirmed booking',
            );
          }
        }

        const lockedInterviewers = await lockInterviewerRows(tx, [
          existing.interviewerId,
          nextInterviewerId,
        ]);

        if (!lockedInterviewers.has(nextInterviewerId)) {
          throw new HttpError(404, 'Interviewer not found');
        }

        if (nextStatus !== SlotStatus.CANCELLED) {
          await assertNoOverlap(tx, nextInterviewerId, nextStartTime, nextEndTime, id);
        }

        return tx.interviewSlot.update({
          where: { id },
          data: {
            interviewerId: nextInterviewerId,
            startTime: nextStartTime,
            endTime: nextEndTime,
            status: nextStatus,
          },
          select: slotSelect,
        });
      }),
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new HttpError(
        409,
        'An interview slot with the exact same interviewer and time range already exists',
      );
    }
    throw error;
  }
};

export const deleteSlot = async (id: string) => {
  return prisma.$transaction(async (tx) => {
    const slotRows = await tx.$queryRaw<Array<{ id: string; status: SlotStatus }>>`
      SELECT id, status FROM interview_slots WHERE id = ${id} FOR UPDATE
    `;

    if (slotRows.length === 0) {
      throw new HttpError(404, 'Interview slot not found');
    }

    const activeBooking = await tx.booking.findFirst({
      where: {
        slotId: id,
        status: BookingStatus.CONFIRMED,
      },
      select: { id: true },
    });

    if (activeBooking) {
      throw new HttpError(409, 'Cannot delete an interview slot with an active booking');
    }

    const historicalBooking = await tx.booking.findFirst({
      where: { slotId: id },
      select: { id: true },
    });

    if (historicalBooking) {
      // Preserve booking history instead of hard-deleting the referenced slot.
      const cancelledSlot = await tx.interviewSlot.update({
        where: { id },
        data: { status: SlotStatus.CANCELLED },
        select: slotSelect,
      });
      return { action: 'cancelled' as const, slot: cancelledSlot };
    }

    await tx.interviewSlot.delete({ where: { id } });
    return { action: 'deleted' as const, id };
  });
};

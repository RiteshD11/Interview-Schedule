import { BookingStatus, OutboxStatus, Prisma, SlotStatus } from '@prisma/client';
import { prisma } from '../config/prisma';
import { HttpError } from '../utils/httpError';
import { runWithDeadlockRetry } from '../utils/transaction';
import {
  CreateBookingInput,
  ListAvailableSlotsQuery,
  RescheduleBookingInput,
} from '../validation/booking.validation';

const publicSlotSelect = {
  id: true,
  interviewerId: true,
  startTime: true,
  endTime: true,
  status: true,
  interviewer: {
    select: {
      id: true,
      name: true,
    },
  },
} satisfies Prisma.InterviewSlotSelect;

const bookingSelect = {
  id: true,
  candidateId: true,
  slotId: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  slot: {
    select: publicSlotSelect,
  },
} satisfies Prisma.BookingSelect;

interface LockedSlotRow {
  id: string;
  status: SlotStatus;
  startTime: Date;
  endTime: Date;
}

/**
 * Global lock ordering for booking transactions (prevents deadlocks):
 * 1. Candidate row in `users` (`FOR UPDATE`)
 * 2. Target slot row(s) in `interview_slots`, sorted lexicographically by ID (`FOR UPDATE`)
 */
const lockCandidateRow = async (
  tx: Prisma.TransactionClient,
  candidateId: string,
): Promise<void> => {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM users WHERE id = ${candidateId} FOR UPDATE
  `;

  if (rows.length === 0) {
    throw new HttpError(404, 'Candidate not found');
  }
};

const lockSlotRows = async (
  tx: Prisma.TransactionClient,
  slotIds: string[],
): Promise<Map<string, LockedSlotRow>> => {
  const uniqueSortedIds = [...new Set(slotIds)].sort();
  const locked = new Map<string, LockedSlotRow>();

  for (const id of uniqueSortedIds) {
    const rows = await tx.$queryRaw<LockedSlotRow[]>`
      SELECT id, status, startTime, endTime
      FROM interview_slots
      WHERE id = ${id}
      FOR UPDATE
    `;
    if (rows.length > 0) {
      locked.set(rows[0].id, rows[0]);
    }
  }

  return locked;
};

export const listAvailableSlots = async (query: ListAvailableSlotsQuery) => {
  const where: Prisma.InterviewSlotWhereInput = {
    status: SlotStatus.AVAILABLE,
    bookings: {
      none: {
        status: BookingStatus.CONFIRMED,
      },
    },
  };

  if (query.interviewerId) {
    where.interviewerId = query.interviewerId;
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
    select: publicSlotSelect,
    orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
  });
};

export const createBooking = async (candidateId: string, input: CreateBookingInput) => {
  return runWithDeadlockRetry(() =>
    prisma.$transaction(async (tx) => {
    // 1. Lock candidate row to serialize concurrent booking attempts by the same candidate.
    await lockCandidateRow(tx, candidateId);

    // Ensure candidate does not already have an active CONFIRMED booking.
    const existingActiveBooking = await tx.booking.findFirst({
      where: {
        candidateId,
        status: BookingStatus.CONFIRMED,
      },
      select: { id: true },
    });

    if (existingActiveBooking) {
      throw new HttpError(409, 'Candidate already has an active booking');
    }

    // 2. Lock slot row to serialize concurrent booking/cancel/reschedule attempts on the slot.
    const lockedSlots = await lockSlotRows(tx, [input.slotId]);
    const slot = lockedSlots.get(input.slotId);

    if (!slot) {
      throw new HttpError(404, 'Interview slot not found');
    }

    if (slot.status === SlotStatus.CANCELLED) {
      throw new HttpError(409, 'Interview slot is cancelled and cannot be booked');
    }

    if (slot.status !== SlotStatus.AVAILABLE) {
      throw new HttpError(409, 'Interview slot is already booked');
    }

    const activeSlotBooking = await tx.booking.findFirst({
      where: {
        slotId: input.slotId,
        status: BookingStatus.CONFIRMED,
      },
      select: { id: true },
    });

    if (activeSlotBooking) {
      throw new HttpError(409, 'Interview slot is already booked');
    }

    // 3. Create confirmed booking and mark slot as BOOKED atomically.
    const booking = await tx.booking.create({
      data: {
        candidateId,
        slotId: input.slotId,
        status: BookingStatus.CONFIRMED,
      },
      select: bookingSelect,
    });

    await tx.interviewSlot.update({
      where: { id: input.slotId },
      data: { status: SlotStatus.BOOKED },
    });

    return {
      ...booking,
      slot: {
        ...booking.slot,
        status: SlotStatus.BOOKED,
      },
    };
  }),
  );
};

export const listCandidateBookings = async (candidateId: string) => {
  return prisma.booking.findMany({
    where: { candidateId },
    select: bookingSelect,
    orderBy: [{ createdAt: 'desc' }],
  });
};

export const getCandidateBookingById = async (candidateId: string, bookingId: string) => {
  const booking = await prisma.booking.findFirst({
    where: {
      id: bookingId,
      candidateId,
    },
    select: bookingSelect,
  });

  // Return 404 for both non-existent bookings and bookings owned by another candidate.
  if (!booking) {
    throw new HttpError(404, 'Booking not found');
  }

  return booking;
};

export const cancelCandidateBooking = async (candidateId: string, bookingId: string) => {
  return runWithDeadlockRetry(() =>
    prisma.$transaction(async (tx) => {
    await lockCandidateRow(tx, candidateId);

    const existing = await tx.booking.findFirst({
      where: {
        id: bookingId,
        candidateId,
      },
      select: {
        id: true,
        slotId: true,
        status: true,
      },
    });

    if (!existing) {
      throw new HttpError(404, 'Booking not found');
    }

    if (existing.status !== BookingStatus.CONFIRMED) {
      throw new HttpError(409, 'Only active confirmed bookings can be cancelled');
    }

    const lockedSlots = await lockSlotRows(tx, [existing.slotId]);
    const slot = lockedSlots.get(existing.slotId);

    const updatedBooking = await tx.booking.update({
      where: { id: existing.id },
      data: { status: BookingStatus.CANCELLED },
      select: bookingSelect,
    });

    // Release the slot back to AVAILABLE only if it was not cancelled by an admin.
    let updatedSlotStatus = slot?.status ?? SlotStatus.AVAILABLE;
    if (slot && slot.status === SlotStatus.BOOKED) {
      await tx.interviewSlot.update({
        where: { id: existing.slotId },
        data: { status: SlotStatus.AVAILABLE },
      });
      updatedSlotStatus = SlotStatus.AVAILABLE;

      // Emit outbox event atomically inside the same transaction so the
      // Python waitlist worker discovers the freed slot by polling MySQL.
      await tx.outboxEvent.create({
        data: {
          eventType: 'BOOKING_CANCELLED',
          aggregateId: existing.id,
          payload: {
            bookingId: existing.id,
            slotId: existing.slotId,
            candidateId,
          },
          status: OutboxStatus.PENDING,
        },
      });
    }

    return {
      ...updatedBooking,
      slot: {
        ...updatedBooking.slot,
        status: updatedSlotStatus,
      },
    };
  }),
  );
};

export const rescheduleCandidateBooking = async (
  candidateId: string,
  bookingId: string,
  input: RescheduleBookingInput,
) => {
  return runWithDeadlockRetry(() =>
    prisma.$transaction(async (tx) => {
    // 1. Lock candidate row first.
    await lockCandidateRow(tx, candidateId);

    const existing = await tx.booking.findFirst({
      where: {
        id: bookingId,
        candidateId,
      },
      select: {
        id: true,
        slotId: true,
        status: true,
      },
    });

    if (!existing) {
      throw new HttpError(404, 'Booking not found');
    }

    if (existing.status !== BookingStatus.CONFIRMED) {
      throw new HttpError(409, 'Only active confirmed bookings can be rescheduled');
    }

    if (existing.slotId === input.newSlotId) {
      throw new HttpError(400, 'New slot must be different from the current slot');
    }

    // 2. Lock both old and new slots in deterministic sorted ID order to avoid deadlocks.
    const lockedSlots = await lockSlotRows(tx, [existing.slotId, input.newSlotId]);
    const oldSlot = lockedSlots.get(existing.slotId);
    const newSlot = lockedSlots.get(input.newSlotId);

    if (!newSlot) {
      throw new HttpError(404, 'Target interview slot not found');
    }

    if (newSlot.status === SlotStatus.CANCELLED) {
      throw new HttpError(409, 'Target interview slot is cancelled and cannot be booked');
    }

    if (newSlot.status !== SlotStatus.AVAILABLE) {
      throw new HttpError(409, 'Target interview slot is already booked');
    }

    const activeNewSlotBooking = await tx.booking.findFirst({
      where: {
        slotId: input.newSlotId,
        status: BookingStatus.CONFIRMED,
      },
      select: { id: true },
    });

    if (activeNewSlotBooking) {
      throw new HttpError(409, 'Target interview slot is already booked');
    }

    // 3. Preserve booking history: mark old booking RESCHEDULED and create new CONFIRMED booking.
    await tx.booking.update({
      where: { id: existing.id },
      data: { status: BookingStatus.RESCHEDULED },
    });

    if (oldSlot && oldSlot.status === SlotStatus.BOOKED) {
      await tx.interviewSlot.update({
        where: { id: existing.slotId },
        data: { status: SlotStatus.AVAILABLE },
      });
    }

    const newBooking = await tx.booking.create({
      data: {
        candidateId,
        slotId: input.newSlotId,
        status: BookingStatus.CONFIRMED,
      },
      select: bookingSelect,
    });

    await tx.interviewSlot.update({
      where: { id: input.newSlotId },
      data: { status: SlotStatus.BOOKED },
    });

    return {
      ...newBooking,
      slot: {
        ...newBooking.slot,
        status: SlotStatus.BOOKED,
      },
    };
  }),
  );
};

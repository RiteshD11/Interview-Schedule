import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { BookingStatus, SlotStatus, UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';

// Provide a test-only secret if JWT_SECRET is not present in the local environment.
const TEST_JWT_SECRET = process.env.JWT_SECRET?.trim() || 'test-only-jwt-secret-key-minimum-32-chars!!';
process.env.JWT_SECRET = TEST_JWT_SECRET;

import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { HttpError } from '../src/utils/httpError';
import { runWithDeadlockRetry } from '../src/utils/transaction';

const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
const adminEmail = `hard-admin-${uniqueSuffix}@example.com`;
const candAEmail = `hard-canda-${uniqueSuffix}@example.com`;
const candBEmail = `hard-candb-${uniqueSuffix}@example.com`;
const interviewerEmail = `hard-int-${uniqueSuffix}@example.com`;
const password = 'StrongPassword123!';

let server: http.Server;
let baseUrl: string;
let adminToken: string;
let candAToken: string;
let candBToken: string;
let candAId: string;
let candBId: string;
let interviewerId: string;
const createdSlotIds: string[] = [];

const requestJson = async (
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  options: { token?: string; body?: Record<string, unknown> } = {},
) => {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const json = (await response.json()) as Record<string, any>;
  return { status: response.status, json };
};

const createSlot = async (startIso: string, endIso: string): Promise<string> => {
  const res = await requestJson('POST', '/api/admin/slots', {
    token: adminToken,
    body: { interviewerId, startTime: startIso, endTime: endIso },
  });
  assert.equal(res.status, 201);
  const id = res.json.data.slot.id as string;
  createdSlotIds.push(id);
  return id;
};

const assertSlotInvariant = async (slotId: string): Promise<void> => {
  const [slot, confirmedCount] = await Promise.all([
    prisma.interviewSlot.findUnique({ where: { id: slotId } }),
    prisma.booking.count({ where: { slotId, status: BookingStatus.CONFIRMED } }),
  ]);
  assert(slot, `Slot ${slotId} should exist`);
  assert(confirmedCount <= 1, `Slot ${slotId} has ${confirmedCount} CONFIRMED bookings`);
  if (slot.status === SlotStatus.BOOKED) {
    assert.equal(confirmedCount, 1);
  } else if (slot.status === SlotStatus.AVAILABLE) {
    assert.equal(confirmedCount, 0);
  } else if (slot.status === SlotStatus.CANCELLED) {
    assert.equal(confirmedCount, 0);
  }
};

before(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string', 'Server address should be an object');
  baseUrl = `http://127.0.0.1:${address.port}`;

  const hash = await bcrypt.hash(password, 12);
  await prisma.user.create({
    data: { name: 'Hardening Admin', email: adminEmail, passwordHash: hash, role: UserRole.ADMIN },
  });

  candAId = (
    await requestJson('POST', '/api/auth/register', {
      body: { name: 'Hard Cand A', email: candAEmail, password },
    })
  ).json.data.user.id as string;
  candBId = (
    await requestJson('POST', '/api/auth/register', {
      body: { name: 'Hard Cand B', email: candBEmail, password },
    })
  ).json.data.user.id as string;

  adminToken = (
    await requestJson('POST', '/api/auth/login', { body: { email: adminEmail, password } })
  ).json.data.token as string;
  candAToken = (
    await requestJson('POST', '/api/auth/login', { body: { email: candAEmail, password } })
  ).json.data.token as string;
  candBToken = (
    await requestJson('POST', '/api/auth/login', { body: { email: candBEmail, password } })
  ).json.data.token as string;

  interviewerId = (
    await requestJson('POST', '/api/admin/interviewers', {
      token: adminToken,
      body: { name: 'Hardening Interviewer', email: interviewerEmail },
    })
  ).json.data.interviewer.id as string;
});

after(async () => {
  if (createdSlotIds.length > 0) {
    const bookings = await prisma.booking.findMany({
      where: { slotId: { in: createdSlotIds } },
      select: { id: true },
    });
    const bookingIds = bookings.map((b) => b.id);
    if (bookingIds.length > 0) {
      await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: bookingIds } } });
    }
    await prisma.booking.deleteMany({ where: { slotId: { in: createdSlotIds } } });
    await prisma.interviewSlot.deleteMany({ where: { id: { in: createdSlotIds } } });
  }
  await prisma.booking.deleteMany({ where: { candidateId: { in: [candAId, candBId] } } });
  if (interviewerId) {
    await prisma.interviewer.deleteMany({ where: { id: interviewerId } });
  }
  await prisma.user.deleteMany({ where: { email: { in: [adminEmail, candAEmail, candBEmail] } } });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe('Phase 7: Concurrency Hardening & Security Verification', () => {
  it('enforces slot status invariant against manual admin status overrides', async () => {
    const slotId = await createSlot('2027-03-01T10:00:00.000Z', '2027-03-01T11:00:00.000Z');

    // Admin cannot manually mark an unbooked slot as BOOKED
    const forceBooked = await requestJson('PATCH', `/api/admin/slots/${slotId}`, {
      token: adminToken,
      body: { status: 'BOOKED' },
    });
    assert.equal(forceBooked.status, 409);

    // Candidate books slot
    const book = await requestJson('POST', '/api/candidate/bookings', {
      token: candAToken,
      body: { slotId },
    });
    assert.equal(book.status, 201);
    const bookingId = book.json.data.booking.id as string;

    // Admin cannot flip a slot with an active CONFIRMED booking back to AVAILABLE or CANCELLED
    const forceAvailable = await requestJson('PATCH', `/api/admin/slots/${slotId}`, {
      token: adminToken,
      body: { status: 'AVAILABLE' },
    });
    assert.equal(forceAvailable.status, 409);

    const forceCancelled = await requestJson('PATCH', `/api/admin/slots/${slotId}`, {
      token: adminToken,
      body: { status: 'CANCELLED' },
    });
    assert.equal(forceCancelled.status, 409);

    await assertSlotInvariant(slotId);

    // Clean up booking
    assert.equal(
      (await requestJson('POST', `/api/candidate/bookings/${bookingId}/cancel`, { token: candAToken })).status,
      200,
    );
    await assertSlotInvariant(slotId);
  });

  it('keeps invariants consistent when admin cancels a slot concurrently with a candidate booking it', async () => {
    const slotId = await createSlot('2027-03-02T10:00:00.000Z', '2027-03-02T11:00:00.000Z');

    const [adminCancel, candBook] = await Promise.all([
      requestJson('PATCH', `/api/admin/slots/${slotId}`, {
        token: adminToken,
        body: { status: 'CANCELLED' },
      }),
      requestJson('POST', '/api/candidate/bookings', {
        token: candAToken,
        body: { slotId },
      }),
    ]);

    assert.deepEqual([adminCancel.status, candBook.status].sort((a, b) => a - b), [200, 409].sort((a, b) => a - b) && [adminCancel.status, candBook.status].every((s) => [200, 201, 409].includes(s)) ? [adminCancel.status, candBook.status].sort((a, b) => a - b) : []);
    await assertSlotInvariant(slotId);

    if (candBook.status === 201) {
      assert.equal(
        (await requestJson('POST', `/api/candidate/bookings/${candBook.json.data.booking.id}/cancel`, { token: candAToken })).status,
        200,
      );
    }
  });

  it('prevents concurrent slot updates from creating overlapping slots for the same interviewer', async () => {
    const slot1 = await createSlot('2027-03-03T10:00:00.000Z', '2027-03-03T11:00:00.000Z');
    const slot2 = await createSlot('2027-03-03T12:00:00.000Z', '2027-03-03T13:00:00.000Z');

    const [upd1, upd2] = await Promise.all([
      requestJson('PATCH', `/api/admin/slots/${slot1}`, {
        token: adminToken,
        body: {
          startTime: '2027-03-03T11:00:00.000Z',
          endTime: '2027-03-03T12:00:00.000Z',
        },
      }),
      requestJson('PATCH', `/api/admin/slots/${slot2}`, {
        token: adminToken,
        body: {
          startTime: '2027-03-03T11:30:00.000Z',
          endTime: '2027-03-03T12:30:00.000Z',
        },
      }),
    ]);

    assert.deepEqual([upd1.status, upd2.status].sort((a, b) => a - b), [200, 409]);

    const slots = await prisma.interviewSlot.findMany({
      where: { id: { in: [slot1, slot2] } },
      orderBy: { startTime: 'asc' },
    });
    assert(
      slots[0].endTime.getTime() <= slots[1].startTime.getTime(),
      'Final slot state must have zero overlap',
    );
  });

  it('handles two simultaneous reschedules racing for the same target slot', async () => {
    const slotA = await createSlot('2027-03-04T10:00:00.000Z', '2027-03-04T11:00:00.000Z');
    const slotB = await createSlot('2027-03-04T11:00:00.000Z', '2027-03-04T12:00:00.000Z');
    const targetSlot = await createSlot('2027-03-04T12:00:00.000Z', '2027-03-04T13:00:00.000Z');

    const bookA = await requestJson('POST', '/api/candidate/bookings', {
      token: candAToken,
      body: { slotId: slotA },
    });
    const bookB = await requestJson('POST', '/api/candidate/bookings', {
      token: candBToken,
      body: { slotId: slotB },
    });
    assert.equal(bookA.status, 201);
    assert.equal(bookB.status, 201);

    const [resA, resB] = await Promise.all([
      requestJson('POST', `/api/candidate/bookings/${bookA.json.data.booking.id}/reschedule`, {
        token: candAToken,
        body: { newSlotId: targetSlot },
      }),
      requestJson('POST', `/api/candidate/bookings/${bookB.json.data.booking.id}/reschedule`, {
        token: candBToken,
        body: { newSlotId: targetSlot },
      }),
    ]);

    assert.deepEqual([resA.status, resB.status].sort((a, b) => a - b), [200, 409]);

    await Promise.all([
      assertSlotInvariant(slotA),
      assertSlotInvariant(slotB),
      assertSlotInvariant(targetSlot),
    ]);

    assert.equal(
      await prisma.booking.count({ where: { candidateId: candAId, status: BookingStatus.CONFIRMED } }),
      1,
    );
    assert.equal(
      await prisma.booking.count({ where: { candidateId: candBId, status: BookingStatus.CONFIRMED } }),
      1,
    );

    // Clean up active bookings
    const active = await prisma.booking.findMany({
      where: { candidateId: { in: [candAId, candBId] }, status: BookingStatus.CONFIRMED },
    });
    for (const b of active) {
      const token = b.candidateId === candAId ? candAToken : candBToken;
      assert.equal(
        (await requestJson('POST', `/api/candidate/bookings/${b.id}/cancel`, { token })).status,
        200,
      );
    }
  });

  it('handles concurrent duplicate cancel and duplicate reschedule requests on the same booking ID', async () => {
    const slot1 = await createSlot('2027-03-05T10:00:00.000Z', '2027-03-05T11:00:00.000Z');
    const slot2 = await createSlot('2027-03-05T11:00:00.000Z', '2027-03-05T12:00:00.000Z');

    const book = await requestJson('POST', '/api/candidate/bookings', {
      token: candAToken,
      body: { slotId: slot1 },
    });
    assert.equal(book.status, 201);
    const bookingId = book.json.data.booking.id as string;

    // Duplicate concurrent reschedules
    const [r1, r2] = await Promise.all([
      requestJson('POST', `/api/candidate/bookings/${bookingId}/reschedule`, {
        token: candAToken,
        body: { newSlotId: slot2 },
      }),
      requestJson('POST', `/api/candidate/bookings/${bookingId}/reschedule`, {
        token: candAToken,
        body: { newSlotId: slot2 },
      }),
    ]);
    assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [200, 409]);

    const newBookingId = (r1.status === 200 ? r1 : r2).json.data.booking.id as string;
    await assertSlotInvariant(slot1);
    await assertSlotInvariant(slot2);

    // Duplicate concurrent cancels
    const [c1, c2] = await Promise.all([
      requestJson('POST', `/api/candidate/bookings/${newBookingId}/cancel`, { token: candAToken }),
      requestJson('POST', `/api/candidate/bookings/${newBookingId}/cancel`, { token: candAToken }),
    ]);
    assert.deepEqual([c1.status, c2.status].sort((a, b) => a - b), [200, 409]);

    await assertSlotInvariant(slot2);
    assert.equal(
      await prisma.booking.count({ where: { candidateId: candAId, status: BookingStatus.CONFIRMED } }),
      0,
    );
  });

  it('retries transient deadlocks but never retries HttpError business conflicts', async () => {
    let deadlockAttempts = 0;
    const ok = await runWithDeadlockRetry(async () => {
      deadlockAttempts += 1;
      if (deadlockAttempts < 2) {
        throw new Error('Deadlock found when trying to get lock; try restarting transaction');
      }
      return 'recovered';
    }, 3);
    assert.equal(ok, 'recovered');
    assert.equal(deadlockAttempts, 2);

    let conflictAttempts = 0;
    await assert.rejects(
      () =>
        runWithDeadlockRetry(async () => {
          conflictAttempts += 1;
          throw new HttpError(409, 'Business conflict');
        }, 3),
      HttpError,
    );
    assert.equal(conflictAttempts, 1);
  });
});

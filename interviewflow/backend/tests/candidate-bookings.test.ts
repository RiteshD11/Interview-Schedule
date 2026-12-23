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

const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
const adminEmail = `book-admin-${uniqueSuffix}@example.com`;
const candAEmail = `book-canda-${uniqueSuffix}@example.com`;
const candBEmail = `book-candb-${uniqueSuffix}@example.com`;
const interviewerEmail = `book-int-${uniqueSuffix}@example.com`;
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
    body: {
      interviewerId,
      startTime: startIso,
      endTime: endIso,
    },
  });
  assert.equal(res.status, 201);
  const id = res.json.data.slot.id as string;
  createdSlotIds.push(id);
  return id;
};

before(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string', 'Server address should be an object');
  baseUrl = `http://127.0.0.1:${address.port}`;

  // Admin fixture created directly in DB
  const hash = await bcrypt.hash(password, 12);
  await prisma.user.create({
    data: { name: 'Booking Admin', email: adminEmail, passwordHash: hash, role: UserRole.ADMIN },
  });

  // Register two candidates
  const regA = await requestJson('POST', '/api/auth/register', {
    body: { name: 'Candidate A', email: candAEmail, password },
  });
  assert.equal(regA.status, 201);
  candAId = regA.json.data.user.id as string;

  const regB = await requestJson('POST', '/api/auth/register', {
    body: { name: 'Candidate B', email: candBEmail, password },
  });
  assert.equal(regB.status, 201);
  candBId = regB.json.data.user.id as string;

  // Login all three
  adminToken = (
    await requestJson('POST', '/api/auth/login', { body: { email: adminEmail, password } })
  ).json.data.token as string;
  candAToken = (
    await requestJson('POST', '/api/auth/login', { body: { email: candAEmail, password } })
  ).json.data.token as string;
  candBToken = (
    await requestJson('POST', '/api/auth/login', { body: { email: candBEmail, password } })
  ).json.data.token as string;

  // Create interviewer
  const intRes = await requestJson('POST', '/api/admin/interviewers', {
    token: adminToken,
    body: { name: 'Booking Interviewer', email: interviewerEmail },
  });
  assert.equal(intRes.status, 201);
  interviewerId = intRes.json.data.interviewer.id as string;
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
  await prisma.user.deleteMany({
    where: { email: { in: [adminEmail, candAEmail, candBEmail] } },
  });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe('Candidate Interview Booking', () => {
  it('returns 401 for unauthenticated requests and 403 for admin users', async () => {
    const dummyId = '00000000-0000-4000-8000-000000000000';

    assert.equal((await requestJson('GET', '/api/candidate/slots')).status, 401);
    assert.equal((await requestJson('POST', '/api/candidate/bookings', { body: { slotId: dummyId } })).status, 401);
    assert.equal((await requestJson('GET', '/api/candidate/bookings')).status, 401);

    assert.equal((await requestJson('GET', '/api/candidate/slots', { token: adminToken })).status, 403);
    assert.equal(
      (await requestJson('POST', '/api/candidate/bookings', { token: adminToken, body: { slotId: dummyId } })).status,
      403,
    );
    assert.equal((await requestJson('GET', '/api/candidate/bookings', { token: adminToken })).status, 403);
  });

  it('lists only available non-cancelled slots with safe interviewer info and date filter', async () => {
    const availableSlotId = await createSlot('2027-02-01T10:00:00.000Z', '2027-02-01T11:00:00.000Z');
    const cancelledSlotId = await createSlot('2027-02-01T11:00:00.000Z', '2027-02-01T12:00:00.000Z');
    await requestJson('PATCH', `/api/admin/slots/${cancelledSlotId}`, {
      token: adminToken,
      body: { status: 'CANCELLED' },
    });

    const listRes = await requestJson('GET', '/api/candidate/slots?date=2027-02-01', {
      token: candAToken,
    });
    assert.equal(listRes.status, 200);
    const ids = (listRes.json.data.slots as Array<{ id: string }>).map((s) => s.id);
    assert(ids.includes(availableSlotId));
    assert(!ids.includes(cancelledSlotId));

    const match = listRes.json.data.slots.find((s: any) => s.id === availableSlotId);
    assert.equal('email' in match.interviewer, false);
  });

  it('handles booking, cancelled/booked/double-booking guards, ownership isolation, and repeat cancel', async () => {
    const slot1 = await createSlot('2027-02-02T10:00:00.000Z', '2027-02-02T11:00:00.000Z');
    const slot2 = await createSlot('2027-02-02T11:00:00.000Z', '2027-02-02T12:00:00.000Z');
    const cancelledSlot = await createSlot('2027-02-02T12:00:00.000Z', '2027-02-02T13:00:00.000Z');
    await requestJson('PATCH', `/api/admin/slots/${cancelledSlot}`, {
      token: adminToken,
      body: { status: 'CANCELLED' },
    });

    // Cannot book cancelled slot
    const cancelAttempt = await requestJson('POST', '/api/candidate/bookings', {
      token: candAToken,
      body: { slotId: cancelledSlot },
    });
    assert.equal(cancelAttempt.status, 409);

    // Candidate A books slot1 (spoofed candidateId must be ignored)
    const bookA = await requestJson('POST', '/api/candidate/bookings', {
      token: candAToken,
      body: { slotId: slot1, candidateId: candBId },
    });
    assert.equal(bookA.status, 201);
    assert.equal(bookA.json.data.booking.candidateId, candAId);
    assert.equal(bookA.json.data.booking.status, 'CONFIRMED');
    const bookingAId = bookA.json.data.booking.id as string;

    // Candidate A cannot book a second active interview
    const secondBooking = await requestJson('POST', '/api/candidate/bookings', {
      token: candAToken,
      body: { slotId: slot2 },
    });
    assert.equal(secondBooking.status, 409);

    // Candidate B cannot book already booked slot1
    const alreadyBooked = await requestJson('POST', '/api/candidate/bookings', {
      token: candBToken,
      body: { slotId: slot1 },
    });
    assert.equal(alreadyBooked.status, 409);

    // Candidate B cannot view, cancel, or reschedule Candidate A's booking (404)
    assert.equal(
      (await requestJson('GET', `/api/candidate/bookings/${bookingAId}`, { token: candBToken })).status,
      404,
    );
    assert.equal(
      (await requestJson('POST', `/api/candidate/bookings/${bookingAId}/cancel`, { token: candBToken })).status,
      404,
    );
    assert.equal(
      (
        await requestJson('POST', `/api/candidate/bookings/${bookingAId}/reschedule`, {
          token: candBToken,
          body: { newSlotId: slot2 },
        })
      ).status,
      404,
    );

    // Failed reschedule to cancelled slot leaves original booking intact
    const failedResched = await requestJson('POST', `/api/candidate/bookings/${bookingAId}/reschedule`, {
      token: candAToken,
      body: { newSlotId: cancelledSlot },
    });
    assert.equal(failedResched.status, 409);

    const stillActive = await prisma.booking.findUnique({ where: { id: bookingAId } });
    assert.equal(stillActive?.status, BookingStatus.CONFIRMED);

    // Successful reschedule moves booking to slot2 and preserves old booking history
    const okResched = await requestJson('POST', `/api/candidate/bookings/${bookingAId}/reschedule`, {
      token: candAToken,
      body: { newSlotId: slot2 },
    });
    assert.equal(okResched.status, 200);
    assert.equal(okResched.json.data.booking.slotId, slot2);
    assert.equal(okResched.json.data.booking.status, 'CONFIRMED');
    const newBookingId = okResched.json.data.booking.id as string;

    const oldBookingDb = await prisma.booking.findUnique({ where: { id: bookingAId } });
    assert.equal(oldBookingDb?.status, BookingStatus.RESCHEDULED);

    const slot1Db = await prisma.interviewSlot.findUnique({ where: { id: slot1 } });
    const slot2Db = await prisma.interviewSlot.findUnique({ where: { id: slot2 } });
    assert.equal(slot1Db?.status, SlotStatus.AVAILABLE);
    assert.equal(slot2Db?.status, SlotStatus.BOOKED);

    // Cancel new booking, then repeated cancel must return 409
    const cancelRes = await requestJson('POST', `/api/candidate/bookings/${newBookingId}/cancel`, {
      token: candAToken,
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.json.data.booking.status, 'CANCELLED');

    const repeatCancel = await requestJson('POST', `/api/candidate/bookings/${newBookingId}/cancel`, {
      token: candAToken,
    });
    assert.equal(repeatCancel.status, 409);
  });

  it('ensures only one of two competing candidates can book the same slot concurrently', async () => {
    const contestedSlot = await createSlot('2027-02-03T10:00:00.000Z', '2027-02-03T11:00:00.000Z');

    const [resA, resB] = await Promise.all([
      requestJson('POST', '/api/candidate/bookings', {
        token: candAToken,
        body: { slotId: contestedSlot },
      }),
      requestJson('POST', '/api/candidate/bookings', {
        token: candBToken,
        body: { slotId: contestedSlot },
      }),
    ]);

    assert.deepEqual([resA.status, resB.status].sort((a, b) => a - b), [201, 409]);

    const confirmedCount = await prisma.booking.count({
      where: { slotId: contestedSlot, status: BookingStatus.CONFIRMED },
    });
    assert.equal(confirmedCount, 1);

    // Clean up winner so both candidates are free for the next test
    const winner = resA.status === 201 ? { token: candAToken, id: resA.json.data.booking.id } : { token: candBToken, id: resB.json.data.booking.id };
    assert.equal(
      (await requestJson('POST', `/api/candidate/bookings/${winner.id}/cancel`, { token: winner.token })).status,
      200,
    );
  });

  it('ensures one candidate concurrently booking two different slots gets at most one active booking', async () => {
    const slotX = await createSlot('2027-02-04T10:00:00.000Z', '2027-02-04T11:00:00.000Z');
    const slotY = await createSlot('2027-02-04T11:00:00.000Z', '2027-02-04T12:00:00.000Z');

    const [res1, res2] = await Promise.all([
      requestJson('POST', '/api/candidate/bookings', {
        token: candAToken,
        body: { slotId: slotX },
      }),
      requestJson('POST', '/api/candidate/bookings', {
        token: candAToken,
        body: { slotId: slotY },
      }),
    ]);

    assert.deepEqual([res1.status, res2.status].sort((a, b) => a - b), [201, 409]);

    const activeCount = await prisma.booking.count({
      where: { candidateId: candAId, status: BookingStatus.CONFIRMED },
    });
    assert.equal(activeCount, 1);

    const winnerId = res1.status === 201 ? res1.json.data.booking.id : res2.json.data.booking.id;
    assert.equal(
      (await requestJson('POST', `/api/candidate/bookings/${winnerId}/cancel`, { token: candAToken })).status,
      200,
    );
  });

  it('keeps slot availability consistent when cancelling and booking concurrently', async () => {
    const slot = await createSlot('2027-02-05T10:00:00.000Z', '2027-02-05T11:00:00.000Z');
    const initial = await requestJson('POST', '/api/candidate/bookings', {
      token: candAToken,
      body: { slotId: slot },
    });
    assert.equal(initial.status, 201);
    const initialBookingId = initial.json.data.booking.id as string;

    const [cancelRes, bookRes] = await Promise.all([
      requestJson('POST', `/api/candidate/bookings/${initialBookingId}/cancel`, {
        token: candAToken,
      }),
      requestJson('POST', '/api/candidate/bookings', {
        token: candBToken,
        body: { slotId: slot },
      }),
    ]);

    assert.equal(cancelRes.status, 200);
    assert([201, 409].includes(bookRes.status));

    // Invariant: slot.status === BOOKED iff there is exactly one CONFIRMED booking on the slot.
    const [slotRow, confirmedCount] = await Promise.all([
      prisma.interviewSlot.findUnique({ where: { id: slot } }),
      prisma.booking.count({ where: { slotId: slot, status: BookingStatus.CONFIRMED } }),
    ]);

    if (bookRes.status === 201) {
      assert.equal(confirmedCount, 1);
      assert.equal(slotRow?.status, SlotStatus.BOOKED);
    } else {
      assert.equal(confirmedCount, 0);
      assert.equal(slotRow?.status, SlotStatus.AVAILABLE);
    }
  });
});

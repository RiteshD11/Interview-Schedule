import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { BookingStatus, OutboxStatus, SlotStatus, UserRole, WaitlistStatus } from '@prisma/client';
import bcrypt from 'bcrypt';

// Provide a test-only secret if JWT_SECRET is not present in the local environment.
const TEST_JWT_SECRET = process.env.JWT_SECRET?.trim() || 'test-only-jwt-secret-key-minimum-32-chars!!';
process.env.JWT_SECRET = TEST_JWT_SECRET;

import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { cancelCandidateBooking } from '../src/services/booking.service';

const execFileAsync = promisify(execFile);

const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
const adminEmail = `obx-admin-${uniqueSuffix}@example.com`;
const candAEmail = `obx-canda-${uniqueSuffix}@example.com`;
const candBEmail = `obx-candb-${uniqueSuffix}@example.com`;
const interviewerEmail = `obx-int-${uniqueSuffix}@example.com`;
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
  urlPath: string,
  options: { token?: string; body?: Record<string, unknown> } = {},
) => {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(`${baseUrl}${urlPath}`, {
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

before(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string', 'Server address should be an object');
  baseUrl = `http://127.0.0.1:${address.port}`;

  const hash = await bcrypt.hash(password, 12);
  await prisma.user.create({
    data: { name: 'Outbox Admin', email: adminEmail, passwordHash: hash, role: UserRole.ADMIN },
  });

  candAId = (
    await requestJson('POST', '/api/auth/register', {
      body: { name: 'Outbox Cand A', email: candAEmail, password },
    })
  ).json.data.user.id as string;
  candBId = (
    await requestJson('POST', '/api/auth/register', {
      body: { name: 'Outbox Cand B', email: candBEmail, password },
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
      body: { name: 'Outbox Interviewer', email: interviewerEmail },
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
      const events = await prisma.outboxEvent.findMany({
        where: { aggregateId: { in: bookingIds } },
        select: { id: true },
      });
      const eventIds = events.map((e) => e.id);
      if (eventIds.length > 0) {
        await prisma.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
        await prisma.outboxEvent.deleteMany({ where: { id: { in: eventIds } } });
      }
    }
    await prisma.waitlistEntry.deleteMany({ where: { slotId: { in: createdSlotIds } } });
    await prisma.booking.deleteMany({ where: { slotId: { in: createdSlotIds } } });
    await prisma.interviewSlot.deleteMany({ where: { id: { in: createdSlotIds } } });
  }
  if (interviewerId) {
    await prisma.interviewer.deleteMany({ where: { id: interviewerId } });
  }
  await prisma.user.deleteMany({ where: { email: { in: [adminEmail, candAEmail, candBEmail] } } });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe('Phase 9: Transactional Outbox Integration', () => {
  it('creates exactly one PENDING BOOKING_CANCELLED event and blocks duplicate/concurrent cancels', async () => {
    const slotId = await createSlot('2027-05-01T10:00:00.000Z', '2027-05-01T11:00:00.000Z');
    const book = await requestJson('POST', '/api/candidate/bookings', {
      token: candAToken,
      body: { slotId },
    });
    assert.equal(book.status, 201);
    const bookingId = book.json.data.booking.id as string;

    // Two concurrent cancellation requests
    const [c1, c2] = await Promise.all([
      requestJson('POST', `/api/candidate/bookings/${bookingId}/cancel`, { token: candAToken }),
      requestJson('POST', `/api/candidate/bookings/${bookingId}/cancel`, { token: candAToken }),
    ]);
    assert.deepEqual([c1.status, c2.status].sort((a, b) => a - b), [200, 409]);

    // Third sequential repeat cancellation
    const c3 = await requestJson('POST', `/api/candidate/bookings/${bookingId}/cancel`, {
      token: candAToken,
    });
    assert.equal(c3.status, 409);

    const events = await prisma.outboxEvent.findMany({
      where: { aggregateId: bookingId, eventType: 'BOOKING_CANCELLED' },
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].status, OutboxStatus.PENDING);
    assert.deepEqual(events[0].payload, {
      bookingId,
      slotId,
      candidateId: candAId,
    });
  });

  it('rolls back booking and slot updates if outbox event insertion fails', async () => {
    const slotId = await createSlot('2027-05-02T10:00:00.000Z', '2027-05-02T11:00:00.000Z');
    const book = await requestJson('POST', '/api/candidate/bookings', {
      token: candAToken,
      body: { slotId },
    });
    assert.equal(book.status, 201);
    const bookingId = book.json.data.booking.id as string;

    const originalTransaction = prisma.$transaction.bind(prisma);
    (prisma as any).$transaction = (fn: any, options?: any) =>
      originalTransaction(async (tx: any) => {
        const proxiedTx = new Proxy(tx, {
          get(target, prop, receiver) {
            if (prop === 'outboxEvent') {
              return {
                create: async () => {
                  throw new Error('Simulated outbox insert failure');
                },
              };
            }
            return Reflect.get(target, prop, receiver);
          },
        });
        return fn(proxiedTx);
      }, options);

    try {
      await assert.rejects(
        () => cancelCandidateBooking(candAId, bookingId),
        /Simulated outbox insert failure/,
      );
    } finally {
      (prisma as any).$transaction = originalTransaction;
    }

    const bookingDb = await prisma.booking.findUnique({ where: { id: bookingId } });
    const slotDb = await prisma.interviewSlot.findUnique({ where: { id: slotId } });
    const eventCount = await prisma.outboxEvent.count({ where: { aggregateId: bookingId } });

    assert.equal(bookingDb?.status, BookingStatus.CONFIRMED);
    assert.equal(slotDb?.status, SlotStatus.BOOKED);
    assert.equal(eventCount, 0);

    // Clean up booking so Candidate A is free for the next test
    assert.equal(
      (await requestJson('POST', `/api/candidate/bookings/${bookingId}/cancel`, { token: candAToken })).status,
      200,
    );
  });

  it('end-to-end: TS cancellation emits PENDING event processed later by Python waitlist worker', async () => {
    const slotId = await createSlot('2027-05-03T10:00:00.000Z', '2027-05-03T11:00:00.000Z');

    // Candidate A books the slot
    const bookA = await requestJson('POST', '/api/candidate/bookings', {
      token: candAToken,
      body: { slotId },
    });
    assert.equal(bookA.status, 201);
    const bookingAId = bookA.json.data.booking.id as string;

    // Candidate B joins the waitlist while slot is BOOKED
    const wlB = await requestJson('POST', '/api/candidate/waitlist', {
      token: candBToken,
      body: { slotId },
    });
    assert.equal(wlB.status, 201);
    const wlBId = wlB.json.data.waitlistEntry.id as string;

    // Candidate A cancels while Python worker is offline
    const cancelA = await requestJson('POST', `/api/candidate/bookings/${bookingAId}/cancel`, {
      token: candAToken,
    });
    assert.equal(cancelA.status, 200);

    const pendingEvent = await prisma.outboxEvent.findFirst({
      where: { aggregateId: bookingAId, eventType: 'BOOKING_CANCELLED' },
    });
    assert(pendingEvent, 'Expected PENDING BOOKING_CANCELLED outbox event');
    assert.equal(pendingEvent.status, OutboxStatus.PENDING);

    // Run the Python waitlist worker once to drain the pending event
    const waitlistDir = path.resolve(__dirname, '../../waitlist-service');
    const pythonBin = path.join(waitlistDir, '.venv', 'Scripts', 'python.exe');
    const pyScript = `
import json
from app.database import get_session_factory
from app.waitlist_service import claim_next_pending_event, process_claimed_event
sf = get_session_factory()
res = None
for _ in range(25):
    ev = claim_next_pending_event(sf)
    if ev is None:
        break
    r = process_claimed_event(sf, ev)
    if ev["id"] == "${pendingEvent.id}":
        res = r
        break
print(json.dumps(res))
`;
    const { stdout } = await execFileAsync(pythonBin, ['-c', pyScript], { cwd: waitlistDir });
    const pyResult = JSON.parse(stdout.trim()) as Record<string, any>;
    assert.equal(pyResult.status, 'assigned');
    assert.equal(pyResult.candidateId, candBId);

    // Verify final database state across all 5 tables
    const [eventAfter, processedRow, slotAfter, wlAfter, oldBookingA, newBookingB] =
      await Promise.all([
        prisma.outboxEvent.findUnique({ where: { id: pendingEvent.id } }),
        prisma.processedEvent.findUnique({ where: { eventId: pendingEvent.id } }),
        prisma.interviewSlot.findUnique({ where: { id: slotId } }),
        prisma.waitlistEntry.findUnique({ where: { id: wlBId } }),
        prisma.booking.findUnique({ where: { id: bookingAId } }),
        prisma.booking.findFirst({
          where: { candidateId: candBId, slotId, status: BookingStatus.CONFIRMED },
        }),
      ]);

    assert.equal(eventAfter?.status, OutboxStatus.PROCESSED);
    assert(processedRow, 'Expected processed_events row');
    assert.equal(slotAfter?.status, SlotStatus.BOOKED);
    assert.equal(wlAfter?.status, WaitlistStatus.ASSIGNED);
    assert.equal(oldBookingA?.status, BookingStatus.CANCELLED);
    assert(newBookingB, 'Expected Candidate B CONFIRMED booking');
  });
});

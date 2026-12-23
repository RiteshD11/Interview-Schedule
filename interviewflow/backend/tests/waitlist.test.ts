import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';

// Provide a test-only secret if JWT_SECRET is not present in the local environment.
const TEST_JWT_SECRET = process.env.JWT_SECRET?.trim() || 'test-only-jwt-secret-key-minimum-32-chars!!';
process.env.JWT_SECRET = TEST_JWT_SECRET;

import app from '../src/app';
import { prisma } from '../src/config/prisma';

const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
const adminEmail = `wl-admin-${uniqueSuffix}@example.com`;
const holderEmail = `wl-holder-${uniqueSuffix}@example.com`;
const waiterEmail = `wl-waiter-${uniqueSuffix}@example.com`;
const interviewerEmail = `wl-int-${uniqueSuffix}@example.com`;
const password = 'StrongPassword123!';

let server: http.Server;
let baseUrl: string;
let adminToken: string;
let holderToken: string;
let waiterToken: string;
let holderId: string;
let waiterId: string;
let interviewerId: string;
let bookedSlotId: string;
let availableSlotId: string;
let cancelledSlotId: string;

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

before(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string', 'Server address should be an object');
  baseUrl = `http://127.0.0.1:${address.port}`;

  const hash = await bcrypt.hash(password, 12);
  await prisma.user.create({
    data: { name: 'Waitlist Admin', email: adminEmail, passwordHash: hash, role: UserRole.ADMIN },
  });

  holderId = (
    await requestJson('POST', '/api/auth/register', {
      body: { name: 'Slot Holder', email: holderEmail, password },
    })
  ).json.data.user.id as string;

  waiterId = (
    await requestJson('POST', '/api/auth/register', {
      body: { name: 'Waitlist Candidate', email: waiterEmail, password },
    })
  ).json.data.user.id as string;

  adminToken = (
    await requestJson('POST', '/api/auth/login', { body: { email: adminEmail, password } })
  ).json.data.token as string;
  holderToken = (
    await requestJson('POST', '/api/auth/login', { body: { email: holderEmail, password } })
  ).json.data.token as string;
  waiterToken = (
    await requestJson('POST', '/api/auth/login', { body: { email: waiterEmail, password } })
  ).json.data.token as string;

  interviewerId = (
    await requestJson('POST', '/api/admin/interviewers', {
      token: adminToken,
      body: { name: 'Waitlist Interviewer', email: interviewerEmail },
    })
  ).json.data.interviewer.id as string;

  bookedSlotId = (
    await requestJson('POST', '/api/admin/slots', {
      token: adminToken,
      body: {
        interviewerId,
        startTime: '2027-04-01T10:00:00.000Z',
        endTime: '2027-04-01T11:00:00.000Z',
      },
    })
  ).json.data.slot.id as string;

  availableSlotId = (
    await requestJson('POST', '/api/admin/slots', {
      token: adminToken,
      body: {
        interviewerId,
        startTime: '2027-04-01T11:00:00.000Z',
        endTime: '2027-04-01T12:00:00.000Z',
      },
    })
  ).json.data.slot.id as string;

  cancelledSlotId = (
    await requestJson('POST', '/api/admin/slots', {
      token: adminToken,
      body: {
        interviewerId,
        startTime: '2027-04-01T12:00:00.000Z',
        endTime: '2027-04-01T13:00:00.000Z',
      },
    })
  ).json.data.slot.id as string;

  await requestJson('PATCH', `/api/admin/slots/${cancelledSlotId}`, {
    token: adminToken,
    body: { status: 'CANCELLED' },
  });

  // Holder books bookedSlotId so it is full
  const book = await requestJson('POST', '/api/candidate/bookings', {
    token: holderToken,
    body: { slotId: bookedSlotId },
  });
  assert.equal(book.status, 201);
});

after(async () => {
  await prisma.waitlistEntry.deleteMany({
    where: { slotId: { in: [bookedSlotId, availableSlotId, cancelledSlotId] } },
  });
  await prisma.booking.deleteMany({
    where: { slotId: { in: [bookedSlotId, availableSlotId, cancelledSlotId] } },
  });
  await prisma.interviewSlot.deleteMany({
    where: { id: { in: [bookedSlotId, availableSlotId, cancelledSlotId] } },
  });
  if (interviewerId) {
    await prisma.interviewer.deleteMany({ where: { id: interviewerId } });
  }
  await prisma.user.deleteMany({
    where: { email: { in: [adminEmail, holderEmail, waiterEmail] } },
  });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe('Candidate Waitlist Enrollment', () => {
  it('returns 401 for unauthenticated requests and 403 for admin users', async () => {
    assert.equal(
      (await requestJson('POST', '/api/candidate/waitlist', { body: { slotId: bookedSlotId } })).status,
      401,
    );
    assert.equal(
      (
        await requestJson('POST', '/api/candidate/waitlist', {
          token: adminToken,
          body: { slotId: bookedSlotId },
        })
      ).status,
      403,
    );
  });

  it('rejects waitlist enrollment when slot is still available or cancelled', async () => {
    const availRes = await requestJson('POST', '/api/candidate/waitlist', {
      token: waiterToken,
      body: { slotId: availableSlotId },
    });
    assert.equal(availRes.status, 409);

    const cancelRes = await requestJson('POST', '/api/candidate/waitlist', {
      token: waiterToken,
      body: { slotId: cancelledSlotId },
    });
    assert.equal(cancelRes.status, 409);
  });

  it('allows candidate enrollment on a booked slot, ignores spoofed candidateId, and blocks duplicates', async () => {
    const enrollRes = await requestJson('POST', '/api/candidate/waitlist', {
      token: waiterToken,
      body: { slotId: bookedSlotId, candidateId: holderId },
    });
    assert.equal(enrollRes.status, 201);
    assert.equal(enrollRes.json.data.waitlistEntry.candidateId, waiterId);
    assert.equal(enrollRes.json.data.waitlistEntry.slotId, bookedSlotId);
    assert.equal(enrollRes.json.data.waitlistEntry.status, 'WAITING');

    // Duplicate enrollment rejected
    const dupRes = await requestJson('POST', '/api/candidate/waitlist', {
      token: waiterToken,
      body: { slotId: bookedSlotId },
    });
    assert.equal(dupRes.status, 409);
  });

  it('rejects waitlist enrollment when candidate already has an active confirmed booking', async () => {
    const res = await requestJson('POST', '/api/candidate/waitlist', {
      token: holderToken,
      body: { slotId: bookedSlotId },
    });
    assert.equal(res.status, 409);
  });
});

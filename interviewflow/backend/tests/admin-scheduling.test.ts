import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { BookingStatus, UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';

// Provide a test-only secret if JWT_SECRET is not present in the local environment.
const TEST_JWT_SECRET = process.env.JWT_SECRET?.trim() || 'test-only-jwt-secret-key-minimum-32-chars!!';
process.env.JWT_SECRET = TEST_JWT_SECRET;

import app from '../src/app';
import { prisma } from '../src/config/prisma';

const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
const adminEmail = `sched-admin-${uniqueSuffix}@example.com`;
const candidateEmail = `sched-candidate-${uniqueSuffix}@example.com`;
const interviewer1Email = `interviewer1-${uniqueSuffix}@example.com`;
const interviewer2Email = `interviewer2-${uniqueSuffix}@example.com`;
const password = 'StrongPassword123!';

let server: http.Server;
let baseUrl: string;
let adminToken: string;
let candidateToken: string;
let candidateId: string;
let interviewer1Id: string;
let interviewer2Id: string;

const createdInterviewerIds: string[] = [];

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

  // Create admin directly in database (never via public registration)
  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.user.create({
    data: {
      name: 'Scheduling Admin',
      email: adminEmail,
      passwordHash,
      role: UserRole.ADMIN,
    },
  });

  // Register candidate via public endpoint
  const reg = await requestJson('POST', '/api/auth/register', {
    body: { name: 'Scheduling Candidate', email: candidateEmail, password },
  });
  assert.equal(reg.status, 201);
  candidateId = reg.json.data.user.id as string;

  const adminLogin = await requestJson('POST', '/api/auth/login', {
    body: { email: adminEmail, password },
  });
  assert.equal(adminLogin.status, 200);
  adminToken = adminLogin.json.data.token as string;

  const candidateLogin = await requestJson('POST', '/api/auth/login', {
    body: { email: candidateEmail, password },
  });
  assert.equal(candidateLogin.status, 200);
  candidateToken = candidateLogin.json.data.token as string;
});

after(async () => {
  if (createdInterviewerIds.length > 0) {
    const slots = await prisma.interviewSlot.findMany({
      where: { interviewerId: { in: createdInterviewerIds } },
      select: { id: true },
    });
    const slotIds = slots.map((s) => s.id);
    if (slotIds.length > 0) {
      await prisma.booking.deleteMany({ where: { slotId: { in: slotIds } } });
      await prisma.interviewSlot.deleteMany({ where: { id: { in: slotIds } } });
    }
    await prisma.interviewer.deleteMany({ where: { id: { in: createdInterviewerIds } } });
  }

  await prisma.user.deleteMany({
    where: { email: { in: [adminEmail, candidateEmail] } },
  });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe('Admin Interviewer & Slot Management', () => {
  it('rejects unauthenticated requests with 401', async () => {
    const res1 = await requestJson('GET', '/api/admin/interviewers');
    const res2 = await requestJson('GET', '/api/admin/slots');
    assert.equal(res1.status, 401);
    assert.equal(res2.status, 401);
  });

  it('forbids candidates from creating, updating, or deleting interviewers or slots (403)', async () => {
    const dummyId = '00000000-0000-4000-8000-000000000000';
    const checks = await Promise.all([
      requestJson('POST', '/api/admin/interviewers', {
        token: candidateToken,
        body: { name: 'Blocked', email: 'blocked@example.com' },
      }),
      requestJson('PATCH', `/api/admin/interviewers/${dummyId}`, {
        token: candidateToken,
        body: { name: 'Blocked' },
      }),
      requestJson('DELETE', `/api/admin/interviewers/${dummyId}`, {
        token: candidateToken,
      }),
      requestJson('POST', '/api/admin/slots', {
        token: candidateToken,
        body: {
          interviewerId: dummyId,
          startTime: '2027-01-10T10:00:00.000Z',
          endTime: '2027-01-10T11:00:00.000Z',
        },
      }),
      requestJson('PATCH', `/api/admin/slots/${dummyId}`, {
        token: candidateToken,
        body: { status: 'CANCELLED' },
      }),
      requestJson('DELETE', `/api/admin/slots/${dummyId}`, {
        token: candidateToken,
      }),
    ]);

    for (const res of checks) {
      assert.equal(res.status, 403);
    }
  });

  it('allows admin to create and retrieve interviewers and rejects duplicate or invalid input', async () => {
    const invalidRes = await requestJson('POST', '/api/admin/interviewers', {
      token: adminToken,
      body: { name: 'A', email: 'not-an-email' },
    });
    assert.equal(invalidRes.status, 400);

    const create1 = await requestJson('POST', '/api/admin/interviewers', {
      token: adminToken,
      body: { name: 'Interviewer One', email: interviewer1Email.toUpperCase() },
    });
    assert.equal(create1.status, 201);
    assert.equal(create1.json.data.interviewer.email, interviewer1Email);
    interviewer1Id = create1.json.data.interviewer.id as string;
    createdInterviewerIds.push(interviewer1Id);

    const dup = await requestJson('POST', '/api/admin/interviewers', {
      token: adminToken,
      body: { name: 'Duplicate One', email: interviewer1Email },
    });
    assert.equal(dup.status, 409);

    const create2 = await requestJson('POST', '/api/admin/interviewers', {
      token: adminToken,
      body: { name: 'Interviewer Two', email: interviewer2Email },
    });
    assert.equal(create2.status, 201);
    interviewer2Id = create2.json.data.interviewer.id as string;
    createdInterviewerIds.push(interviewer2Id);

    const getRes = await requestJson('GET', `/api/admin/interviewers/${interviewer1Id}`, {
      token: adminToken,
    });
    assert.equal(getRes.status, 200);
    assert.equal(getRes.json.data.interviewer.id, interviewer1Id);
  });

  it('rejects slots with endTime before or equal to startTime', async () => {
    const equalRes = await requestJson('POST', '/api/admin/slots', {
      token: adminToken,
      body: {
        interviewerId: interviewer1Id,
        startTime: '2027-01-10T10:00:00.000Z',
        endTime: '2027-01-10T10:00:00.000Z',
      },
    });
    assert.equal(equalRes.status, 400);

    const beforeRes = await requestJson('POST', '/api/admin/slots', {
      token: adminToken,
      body: {
        interviewerId: interviewer1Id,
        startTime: '2027-01-10T11:00:00.000Z',
        endTime: '2027-01-10T10:00:00.000Z',
      },
    });
    assert.equal(beforeRes.status, 400);
  });

  it('allows creating, retrieving, adjacent slots, and cross-interviewer overlaps while rejecting same-interviewer overlaps', async () => {
    // Base slot: 10:00 - 11:00 for interviewer 1
    const baseSlot = await requestJson('POST', '/api/admin/slots', {
      token: adminToken,
      body: {
        interviewerId: interviewer1Id,
        startTime: '2027-01-10T10:00:00.000Z',
        endTime: '2027-01-10T11:00:00.000Z',
      },
    });
    assert.equal(baseSlot.status, 201);
    const baseSlotId = baseSlot.json.data.slot.id as string;

    // Overlapping slot for SAME interviewer: 10:30 - 11:30 -> 409
    const overlapSame = await requestJson('POST', '/api/admin/slots', {
      token: adminToken,
      body: {
        interviewerId: interviewer1Id,
        startTime: '2027-01-10T10:30:00.000Z',
        endTime: '2027-01-10T11:30:00.000Z',
      },
    });
    assert.equal(overlapSame.status, 409);

    // Adjacent slot for SAME interviewer: 11:00 - 12:00 -> 201
    const adjacent = await requestJson('POST', '/api/admin/slots', {
      token: adminToken,
      body: {
        interviewerId: interviewer1Id,
        startTime: '2027-01-10T11:00:00.000Z',
        endTime: '2027-01-10T12:00:00.000Z',
      },
    });
    assert.equal(adjacent.status, 201);
    const adjacentSlotId = adjacent.json.data.slot.id as string;

    // Overlapping slot for DIFFERENT interviewer: 10:00 - 11:00 -> 201
    const overlapOther = await requestJson('POST', '/api/admin/slots', {
      token: adminToken,
      body: {
        interviewerId: interviewer2Id,
        startTime: '2027-01-10T10:00:00.000Z',
        endTime: '2027-01-10T11:00:00.000Z',
      },
    });
    assert.equal(overlapOther.status, 201);

    // Updating adjacent slot to overlap base slot -> 409
    const updateOverlap = await requestJson('PATCH', `/api/admin/slots/${adjacentSlotId}`, {
      token: adminToken,
      body: {
        startTime: '2027-01-10T10:45:00.000Z',
        endTime: '2027-01-10T12:00:00.000Z',
      },
    });
    assert.equal(updateOverlap.status, 409);

    // Retrieve & filter by interviewer + UTC date
    const listRes = await requestJson(
      'GET',
      `/api/admin/slots?interviewerId=${interviewer1Id}&date=2027-01-10`,
      { token: adminToken },
    );
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.data.slots.length, 2);

    const getRes = await requestJson('GET', `/api/admin/slots/${baseSlotId}`, {
      token: adminToken,
    });
    assert.equal(getRes.status, 200);
    assert.equal(getRes.json.data.slot.id, baseSlotId);
  });

  it('prevents concurrent overlapping slot creation for the same interviewer', async () => {
    const [resA, resB] = await Promise.all([
      requestJson('POST', '/api/admin/slots', {
        token: adminToken,
        body: {
          interviewerId: interviewer1Id,
          startTime: '2027-01-11T14:00:00.000Z',
          endTime: '2027-01-11T15:00:00.000Z',
        },
      }),
      requestJson('POST', '/api/admin/slots', {
        token: adminToken,
        body: {
          interviewerId: interviewer1Id,
          startTime: '2027-01-11T14:30:00.000Z',
          endTime: '2027-01-11T15:30:00.000Z',
        },
      }),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);
  });

  it('prevents hard-deleting an interviewer with existing slot history', async () => {
    const res = await requestJson('DELETE', `/api/admin/interviewers/${interviewer1Id}`, {
      token: adminToken,
    });
    assert.equal(res.status, 409);
  });

  it('prevents deleting a slot that has an active booking', async () => {
    const slotRes = await requestJson('POST', '/api/admin/slots', {
      token: adminToken,
      body: {
        interviewerId: interviewer2Id,
        startTime: '2027-01-12T09:00:00.000Z',
        endTime: '2027-01-12T10:00:00.000Z',
      },
    });
    assert.equal(slotRes.status, 201);
    const slotId = slotRes.json.data.slot.id as string;

    await prisma.booking.create({
      data: {
        candidateId,
        slotId,
        status: BookingStatus.CONFIRMED,
      },
    });

    const deleteRes = await requestJson('DELETE', `/api/admin/slots/${slotId}`, {
      token: adminToken,
    });
    assert.equal(deleteRes.status, 409);
  });
});

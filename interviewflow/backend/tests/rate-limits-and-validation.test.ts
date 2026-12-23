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
import { hashResetToken } from '../src/services/auth.service';

const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
const hashCheckEmail = `hash-check-${uniqueSuffix}@example.com`;
const resetCheckEmail = `reset-check-${uniqueSuffix}@example.com`;
const adminEmail = `val-admin-${uniqueSuffix}@example.com`;
const password = 'StrongPassword123!';

let server: http.Server;
let baseUrl: string;
let adminToken: string;
let candidateToken: string;

const requestJson = async (
  method: 'GET' | 'POST',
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

before(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string', 'Server address should be an object');
  baseUrl = `http://127.0.0.1:${address.port}`;

  const adminHash = await bcrypt.hash(password, 12);
  await prisma.user.create({
    data: { name: 'Val Admin', email: adminEmail, passwordHash: adminHash, role: UserRole.ADMIN },
  });

  // Register users BEFORE exhausting rate limits
  const regHash = await requestJson('POST', '/api/auth/register', {
    body: { name: 'Hash Check User', email: hashCheckEmail, password },
  });
  assert.equal(regHash.status, 201);

  const regReset = await requestJson('POST', '/api/auth/register', {
    body: { name: 'Reset Check User', email: resetCheckEmail, password },
  });
  assert.equal(regReset.status, 201);

  adminToken = (
    await requestJson('POST', '/api/auth/login', { body: { email: adminEmail, password } })
  ).json.data.token as string;
  candidateToken = (
    await requestJson('POST', '/api/auth/login', { body: { email: hashCheckEmail, password } })
  ).json.data.token as string;
});

after(async () => {
  await prisma.user.deleteMany({
    where: { email: { in: [hashCheckEmail, resetCheckEmail, adminEmail] } },
  });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe('Phase 10: Security Storage, Validation & Rate Limiting', () => {
  it('stores passwords as valid bcrypt hashes (never plaintext)', async () => {
    const dbUser = await prisma.user.findUnique({
      where: { email: hashCheckEmail },
      select: { passwordHash: true },
    });
    assert(dbUser, 'Registered user must exist in MySQL');
    assert.notEqual(dbUser.passwordHash, password);
    assert.match(dbUser.passwordHash, /^\$2[aby]\$12\$.{53}$/);
    assert.equal(await bcrypt.compare(password, dbUser.passwordHash), true);
  });

  it('stores only a SHA-256 hash for forgot-password with ~15-minute expiry', async () => {
    const originalInfo = console.info;
    let capturedRawToken: string | undefined;

    // Intercept dev log without printing the raw token to test output.
    console.info = (...args: unknown[]) => {
      const msg = args.map(String).join(' ');
      const match = /Token:\s*([a-f0-9]{64})/i.exec(msg);
      if (match) {
        capturedRawToken = match[1];
      }
    };

    try {
      const res = await requestJson('POST', '/api/auth/forgot-password', {
        body: { email: resetCheckEmail },
      });
      assert.equal(res.status, 200);
    } finally {
      console.info = originalInfo;
    }

    assert(capturedRawToken, 'Expected dev-mode reset token to be generated');

    const user = await prisma.user.findUnique({ where: { email: resetCheckEmail } });
    assert(user);

    const tokenRow = await prisma.passwordResetToken.findFirst({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
    });
    assert(tokenRow, 'Expected password_reset_tokens row in MySQL');
    assert.notEqual(tokenRow.tokenHash, capturedRawToken);
    assert.equal(tokenRow.tokenHash, hashResetToken(capturedRawToken));

    const ttlMinutes = (tokenRow.expiresAt.getTime() - tokenRow.createdAt.getTime()) / 60_000;
    assert(ttlMinutes >= 14.5 && ttlMinutes <= 15.5, `Expected ~15m TTL, got ${ttlMinutes.toFixed(2)}m`);
  });

  it('rejects malformed UUID route params and invalid calendar dates with HTTP 400', async () => {
    const badIds = [
      await requestJson('GET', '/api/admin/interviewers/not-a-uuid', { token: adminToken }),
      await requestJson('GET', '/api/admin/slots/not-a-uuid', { token: adminToken }),
      await requestJson('GET', '/api/candidate/bookings/not-a-uuid', { token: candidateToken }),
    ];
    for (const res of badIds) {
      assert.equal(res.status, 400);
      assert.equal(res.json.message, 'Validation failed');
    }

    const badDates = [
      await requestJson('GET', '/api/admin/slots?date=2027-99-99', { token: adminToken }),
      await requestJson('GET', '/api/candidate/slots?date=2027-02-30', { token: candidateToken }),
      await requestJson('GET', '/api/candidate/slots?date=invalid-date', { token: candidateToken }),
    ];
    for (const res of badDates) {
      assert.equal(res.status, 400);
      assert.equal(res.json.message, 'Validation failed');
    }

    // Valid requests remain unaffected
    assert.equal((await requestJson('GET', '/api/candidate/slots?date=2027-06-01', { token: candidateToken })).status, 200);
    assert.equal((await requestJson('GET', '/api/admin/slots?date=2027-06-01', { token: adminToken })).status, 200);
  });

  it('enforces forgot-password rate limit (5 allowed per window, 6th returns HTTP 429)', async () => {
    // 1 request already ran above in the token storage test, so 4 more reach the limit of 5.
    for (let i = 0; i < 4; i += 1) {
      const res = await requestJson('POST', '/api/auth/forgot-password', {
        body: { email: `rl-reset-${i}-${uniqueSuffix}@example.com` },
      });
      assert.notEqual(res.status, 429, `Request ${i + 2} should not be rate-limited`);
    }

    const sixth = await requestJson('POST', '/api/auth/forgot-password', {
      body: { email: `rl-reset-6-${uniqueSuffix}@example.com` },
    });
    assert.equal(sixth.status, 429);
    assert.equal(sixth.json.status, 'error');
  });

  it('enforces login rate limit (10 allowed per window, 11th returns HTTP 429)', async () => {
    // 2 login requests already ran in before(), so 8 more reach the limit of 10.
    for (let i = 0; i < 8; i += 1) {
      const res = await requestJson('POST', '/api/auth/login', {
        body: { email: `rl-login-${i}-${uniqueSuffix}@example.com`, password: 'WrongPassword123!' },
      });
      assert.notEqual(res.status, 429, `Login attempt ${i + 3} should not be rate-limited`);
    }

    const eleventh = await requestJson('POST', '/api/auth/login', {
      body: { email: hashCheckEmail, password },
    });
    assert.equal(eleventh.status, 429);
    assert.equal(eleventh.json.status, 'error');
  });
});

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';

// Provide a test-only secret if JWT_SECRET is not present in the local environment.
const TEST_JWT_SECRET = process.env.JWT_SECRET?.trim() || 'test-only-jwt-secret-key-minimum-32-chars!!';
process.env.JWT_SECRET = TEST_JWT_SECRET;

import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { hashResetToken } from '../src/services/auth.service';

const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
const logoutUserEmail = `logout-${uniqueSuffix}@example.com`;
const resetUserEmail = `reset-${uniqueSuffix}@example.com`;
const unknownResetEmail = `unknown-reset-${uniqueSuffix}@example.com`;
const initialPassword = 'InitialPassword123!';
const updatedPassword = 'UpdatedPassword456!';

let server: http.Server;
let baseUrl: string;

before(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string', 'Server address should be an object');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await prisma.user.deleteMany({
    where: {
      email: {
        in: [logoutUserEmail, resetUserEmail],
      },
    },
  });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

const postJson = async (
  path: string,
  body: Record<string, unknown>,
  token?: string,
) => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const json = (await response.json()) as Record<string, any>;
  return { status: response.status, json };
};

describe('Authentication API (Part 2: Logout & Password Reset)', () => {
  it('individual logout revokes only the current token and persists it in MySQL', async () => {
    const reg = await postJson('/api/auth/register', {
      name: 'Logout Test User',
      email: logoutUserEmail,
      password: initialPassword,
    });
    assert.equal(reg.status, 201);
    const userId = reg.json.data.user.id as string;

    const loginA = await postJson('/api/auth/login', {
      email: logoutUserEmail,
      password: initialPassword,
    });
    const loginB = await postJson('/api/auth/login', {
      email: logoutUserEmail,
      password: initialPassword,
    });
    assert.equal(loginA.status, 200);
    assert.equal(loginB.status, 200);

    const tokenA = loginA.json.data.token as string;
    const tokenB = loginB.json.data.token as string;

    const decodedA = jwt.verify(tokenA, TEST_JWT_SECRET) as jwt.JwtPayload;
    const decodedB = jwt.verify(tokenB, TEST_JWT_SECRET) as jwt.JwtPayload;
    assert.equal(typeof decodedA.jti, 'string');
    assert.equal(typeof decodedA.tv, 'number');
    assert.notEqual(decodedA.jti, decodedB.jti);

    // Logout token A
    const logoutARes = await postJson('/api/auth/logout', {}, tokenA);
    assert.equal(logoutARes.status, 200);

    // Verify revoked token row is persisted in MySQL
    const persisted = await prisma.revokedToken.findUnique({
      where: { jti: decodedA.jti as string },
    });
    assert(persisted, 'RevokedToken row must be persisted in MySQL');
    assert.equal(persisted.userId, userId);
    assert(persisted.expiresAt > new Date());

    // Token A must now be rejected by authenticate middleware
    const replayA = await postJson('/api/auth/logout', {}, tokenA);
    assert.equal(replayA.status, 401);

    // Token B for the SAME user must still be valid
    const logoutBRes = await postJson('/api/auth/logout', {}, tokenB);
    assert.equal(logoutBRes.status, 200);

    // Token B is now also rejected after its own logout
    const replayB = await postJson('/api/auth/logout', {}, tokenB);
    assert.equal(replayB.status, 401);
  });

  it('forgot-password returns an identical generic response for existing and unknown emails', async () => {
    const reg = await postJson('/api/auth/register', {
      name: 'Reset Test User',
      email: resetUserEmail,
      password: initialPassword,
    });
    assert.equal(reg.status, 201);

    const existingRes = await postJson('/api/auth/forgot-password', { email: resetUserEmail });
    const unknownRes = await postJson('/api/auth/forgot-password', { email: unknownResetEmail });

    assert.equal(existingRes.status, 200);
    assert.equal(unknownRes.status, 200);
    assert.deepEqual(existingRes.json, unknownRes.json);
    assert.equal('token' in existingRes.json, false);
  });

  it('rejects invalid and expired reset tokens', async () => {
    const invalidRes = await postJson('/api/auth/reset-password', {
      token: 'non-existent-reset-token-value',
      newPassword: updatedPassword,
    });
    assert.equal(invalidRes.status, 400);

    const user = await prisma.user.findUnique({ where: { email: resetUserEmail } });
    assert(user);

    const expiredRawToken = crypto.randomBytes(32).toString('hex');
    await prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: hashResetToken(expiredRawToken),
        expiresAt: new Date(Date.now() - 60_000), // expired 1 minute ago
      },
    });

    const expiredRes = await postJson('/api/auth/reset-password', {
      token: expiredRawToken,
      newPassword: updatedPassword,
    });
    assert.equal(expiredRes.status, 400);
  });

  it('valid reset token changes password, blocks reuse & old password, and revokes all old access tokens', async () => {
    const userBefore = await prisma.user.findUnique({ where: { email: resetUserEmail } });
    assert(userBefore);

    // Issue two active access tokens before password reset
    const login1 = await postJson('/api/auth/login', {
      email: resetUserEmail,
      password: initialPassword,
    });
    const login2 = await postJson('/api/auth/login', {
      email: resetUserEmail,
      password: initialPassword,
    });
    assert.equal(login1.status, 200);
    assert.equal(login2.status, 200);

    const oldToken1 = login1.json.data.token as string;
    const oldToken2 = login2.json.data.token as string;

    // Create a valid reset token storing ONLY its SHA-256 hash
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashResetToken(rawToken);
    assert.notEqual(rawToken, tokenHash);

    await prisma.passwordResetToken.create({
      data: {
        userId: userBefore.id,
        tokenHash,
        expiresAt: new Date(Date.now() + 15 * 60_000),
      },
    });

    // Reject oversized multibyte password during reset
    const oversizedRes = await postJson('/api/auth/reset-password', {
      token: rawToken,
      newPassword: 'é'.repeat(37), // 74 UTF-8 bytes
    });
    assert.equal(oversizedRes.status, 400);

    // Reset password with valid token
    const resetRes = await postJson('/api/auth/reset-password', {
      token: rawToken,
      newPassword: updatedPassword,
    });
    assert.equal(resetRes.status, 200);

    // Token must now be marked used
    const consumedRecord = await prisma.passwordResetToken.findUnique({ where: { tokenHash } });
    assert(consumedRecord?.usedAt instanceof Date);

    // Reusing the reset token must fail
    const reuseRes = await postJson('/api/auth/reset-password', {
      token: rawToken,
      newPassword: 'AnotherValidPassword789!',
    });
    assert.equal(reuseRes.status, 400);

    // User.tokenVersion must have incremented
    const userAfter = await prisma.user.findUnique({ where: { email: resetUserEmail } });
    assert(userAfter);
    assert.equal(userAfter.tokenVersion, userBefore.tokenVersion + 1);

    // BOTH old access tokens must be rejected (global invalidation via tokenVersion)
    const useOld1 = await postJson('/api/auth/logout', {}, oldToken1);
    const useOld2 = await postJson('/api/auth/logout', {}, oldToken2);
    assert.equal(useOld1.status, 401);
    assert.equal(useOld2.status, 401);

    // Old password must be rejected
    const oldLogin = await postJson('/api/auth/login', {
      email: resetUserEmail,
      password: initialPassword,
    });
    assert.equal(oldLogin.status, 401);

    // New password must succeed and carry the incremented tokenVersion
    const newLogin = await postJson('/api/auth/login', {
      email: resetUserEmail,
      password: updatedPassword,
    });
    assert.equal(newLogin.status, 200);
    const decodedNew = jwt.verify(newLogin.json.data.token as string, TEST_JWT_SECRET) as jwt.JwtPayload;
    assert.equal(decodedNew.tv, userAfter.tokenVersion);
  });
});

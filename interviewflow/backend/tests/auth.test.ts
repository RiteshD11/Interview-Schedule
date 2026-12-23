import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

// Provide a test-only secret if JWT_SECRET is not present in the local environment.
const TEST_JWT_SECRET = process.env.JWT_SECRET?.trim() || 'test-only-jwt-secret-key-minimum-32-chars!!';
process.env.JWT_SECRET = TEST_JWT_SECRET;

import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { registerCandidate } from '../src/services/auth.service';
import { HttpError } from '../src/utils/httpError';

const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
const candidateEmail = `candidate-${uniqueSuffix}@example.com`;
const adminAttemptEmail = `admin-attempt-${uniqueSuffix}@example.com`;
const multibyteValidEmail = `multibyte-valid-${uniqueSuffix}@example.com`;
const multibyteOversizedEmail = `multibyte-oversized-${uniqueSuffix}@example.com`;
const unknownEmail = `unknown-${uniqueSuffix}@example.com`;
const password = 'StrongPassword123!';
// 36 * 'é' = 36 characters, exactly 72 UTF-8 bytes
const validMultibytePassword = 'é'.repeat(36);
// 37 * 'é' = 37 characters (under 72 chars), 74 UTF-8 bytes (exceeds 72 bytes)
const oversizedMultibytePassword = 'é'.repeat(37);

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
        in: [candidateEmail, adminAttemptEmail, multibyteValidEmail, multibyteOversizedEmail],
      },
    },
  });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

const postJson = async (path: string, body: Record<string, unknown>) => {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await response.json()) as Record<string, any>;
  return { status: response.status, json };
};

describe('Authentication API (Part 1)', () => {
  it('registers a candidate successfully and never returns passwordHash', async () => {
    const { status, json } = await postJson('/api/auth/register', {
      name: 'Test Candidate',
      email: candidateEmail.toUpperCase(),
      password,
    });

    assert.equal(status, 201);
    assert.equal(json.status, 'success');
    assert.equal(json.data.user.email, candidateEmail);
    assert.equal(json.data.user.role, 'CANDIDATE');
    assert.equal('passwordHash' in json.data.user, false);
    assert.equal('password' in json.data.user, false);
  });

  it('rejects duplicate email registration with HTTP 409', async () => {
    const { status, json } = await postJson('/api/auth/register', {
      name: 'Duplicate Candidate',
      email: candidateEmail,
      password,
    });

    assert.equal(status, 409);
    assert.equal(json.status, 'error');
  });

  it('ignores role ADMIN during public registration and assigns CANDIDATE', async () => {
    const { status, json } = await postJson('/api/auth/register', {
      name: 'Sneaky Admin Attempt',
      email: adminAttemptEmail,
      password,
      role: 'ADMIN',
    });

    assert.equal(status, 201);
    assert.equal(json.data.user.role, 'CANDIDATE');
    assert.equal('passwordHash' in json.data.user, false);

    const dbUser = await prisma.user.findUnique({
      where: { email: adminAttemptEmail },
      select: { role: true },
    });
    assert.equal(dbUser?.role, 'CANDIDATE');
  });

  it('logs in successfully and returns a signed JWT with user id and role', async () => {
    const { status, json } = await postJson('/api/auth/login', {
      email: candidateEmail,
      password,
    });

    assert.equal(status, 200);
    assert.equal(json.status, 'success');
    assert.equal(typeof json.data.token, 'string');
    assert.equal('passwordHash' in json.data.user, false);

    const decoded = jwt.verify(json.data.token, TEST_JWT_SECRET) as jwt.JwtPayload;
    assert.equal(decoded.sub, json.data.user.id);
    assert.equal(decoded.role, 'CANDIDATE');
    assert.equal(typeof decoded.exp, 'number');
  });

  it('rejects login with an incorrect password using a generic error', async () => {
    const { status, json } = await postJson('/api/auth/login', {
      email: candidateEmail,
      password: 'WrongPassword123!',
    });

    assert.equal(status, 401);
    assert.equal(json.status, 'error');
    assert.equal(json.message, 'Invalid email or password');
  });

  it('rejects login with an unknown email using the same generic error', async () => {
    const { status, json } = await postJson('/api/auth/login', {
      email: unknownEmail,
      password,
    });

    assert.equal(status, 401);
    assert.equal(json.status, 'error');
    assert.equal(json.message, 'Invalid email or password');
  });

  it('accepts a multibyte password within 72 UTF-8 bytes during registration and login', async () => {
    assert.equal(Buffer.byteLength(validMultibytePassword, 'utf8'), 72);

    const registerRes = await postJson('/api/auth/register', {
      name: 'Multibyte User',
      email: multibyteValidEmail,
      password: validMultibytePassword,
    });
    assert.equal(registerRes.status, 201);

    const loginRes = await postJson('/api/auth/login', {
      email: multibyteValidEmail,
      password: validMultibytePassword,
    });
    assert.equal(loginRes.status, 200);
    assert.equal(typeof loginRes.json.data.token, 'string');
  });

  it('rejects a multibyte password exceeding 72 UTF-8 bytes on registration and login with HTTP 400', async () => {
    assert.equal(oversizedMultibytePassword.length < 72, true);
    assert.equal(Buffer.byteLength(oversizedMultibytePassword, 'utf8') > 72, true);

    const registerRes = await postJson('/api/auth/register', {
      name: 'Oversized Password User',
      email: multibyteOversizedEmail,
      password: oversizedMultibytePassword,
    });
    assert.equal(registerRes.status, 400);
    assert.equal(registerRes.json.status, 'error');
    assert.equal(registerRes.json.message, 'Validation failed');
    assert.equal(registerRes.json.errors[0].field, 'password');

    const loginRes = await postJson('/api/auth/login', {
      email: multibyteValidEmail,
      password: oversizedMultibytePassword,
    });
    assert.equal(loginRes.status, 400);
    assert.equal(loginRes.json.status, 'error');
    assert.equal(loginRes.json.message, 'Validation failed');
    assert.equal(loginRes.json.errors[0].field, 'password');
  });

  it('rejects an oversized password in the auth service before calling bcrypt.hash', async (t) => {
    const hashSpy = t.mock.method(bcrypt, 'hash');

    await assert.rejects(
      () =>
        registerCandidate({
          name: 'Direct Service Oversized',
          email: multibyteOversizedEmail,
          password: oversizedMultibytePassword,
        }),
      (err: unknown) => {
        assert(err instanceof HttpError);
        assert.equal(err.statusCode, 400);
        assert.equal(err.message, 'Password must not exceed 72 UTF-8 bytes');
        return true;
      },
    );

    assert.equal(hashSpy.mock.callCount(), 0);
  });
});

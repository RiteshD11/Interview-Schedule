import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

// Provide a test-only secret if JWT_SECRET is not present in the local environment.
const TEST_JWT_SECRET = process.env.JWT_SECRET?.trim() || 'test-only-jwt-secret-key-minimum-32-chars!!';
process.env.JWT_SECRET = TEST_JWT_SECRET;

import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { authorizeRoles } from '../src/middleware/authorize.middleware';
import { HttpError } from '../src/utils/httpError';

const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
const candidateEmail = `rbac-candidate-${uniqueSuffix}@example.com`;
const adminEmail = `rbac-admin-${uniqueSuffix}@example.com`;
const spoofedAdminEmail = `rbac-spoof-${uniqueSuffix}@example.com`;
const password = 'StrongPassword123!';

let server: http.Server;
let baseUrl: string;
let candidateId: string;
let adminId: string;
let candidateToken: string;
let adminToken: string;

const requestJson = async (
  method: 'GET' | 'POST',
  path: string,
  options: { token?: string; body?: Record<string, unknown>; headers?: Record<string, string> } = {},
) => {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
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

  // Register candidate via public endpoint
  const reg = await requestJson('POST', '/api/auth/register', {
    body: { name: 'RBAC Candidate', email: candidateEmail, password },
  });
  assert.equal(reg.status, 201);
  candidateId = reg.json.data.user.id as string;

  // Create admin fixture directly in the database (never via public registration)
  const adminPasswordHash = await bcrypt.hash(password, 12);
  const admin = await prisma.user.create({
    data: {
      name: 'RBAC Admin',
      email: adminEmail,
      passwordHash: adminPasswordHash,
      role: UserRole.ADMIN,
    },
    select: { id: true },
  });
  adminId = admin.id;

  const candidateLogin = await requestJson('POST', '/api/auth/login', {
    body: { email: candidateEmail, password },
  });
  assert.equal(candidateLogin.status, 200);
  candidateToken = candidateLogin.json.data.token as string;

  const adminLogin = await requestJson('POST', '/api/auth/login', {
    body: { email: adminEmail, password },
  });
  assert.equal(adminLogin.status, 200);
  adminToken = adminLogin.json.data.token as string;
});

after(async () => {
  await prisma.user.deleteMany({
    where: {
      email: {
        in: [candidateEmail, adminEmail, spoofedAdminEmail],
      },
    },
  });
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe('Role-Based Authorization (RBAC)', () => {
  it('returns 401 for unauthenticated requests to protected routes', async () => {
    const adminRes = await requestJson('GET', '/api/admin/dashboard');
    const candidateRes = await requestJson('GET', '/api/candidate/profile');

    assert.equal(adminRes.status, 401);
    assert.equal(candidateRes.status, 401);
  });

  it('authorizeRoles returns 401 when req.auth is missing', () => {
    const middleware = authorizeRoles(UserRole.ADMIN);
    let capturedError: unknown;
    middleware({} as any, {} as any, (err?: unknown) => {
      capturedError = err;
    });
    assert(capturedError instanceof HttpError);
    assert.equal(capturedError.statusCode, 401);
  });

  it('allows candidate to access candidate profile using only authenticated user ID', async () => {
    const res = await requestJson('GET', `/api/candidate/profile?id=${adminId}&userId=${adminId}`, {
      token: candidateToken,
      headers: { 'x-user-id': adminId, 'x-role': 'ADMIN' },
    });

    assert.equal(res.status, 200);
    assert.equal(res.json.status, 'success');
    assert.equal(res.json.data.profile.id, candidateId);
    assert.equal(res.json.data.profile.email, candidateEmail);
    assert.equal(res.json.data.profile.role, 'CANDIDATE');
    assert.equal('passwordHash' in res.json.data.profile, false);
    assert.equal('tokenVersion' in res.json.data.profile, false);
  });

  it('forbids candidate from accessing admin dashboard (403) even with spoofed role headers', async () => {
    const res = await requestJson('GET', '/api/admin/dashboard?role=ADMIN', {
      token: candidateToken,
      headers: { 'x-role': 'ADMIN' },
    });

    assert.equal(res.status, 403);
    assert.equal(res.json.status, 'error');
  });

  it('allows admin to access admin dashboard', async () => {
    const res = await requestJson('GET', '/api/admin/dashboard', {
      token: adminToken,
    });

    assert.equal(res.status, 200);
    assert.equal(res.json.status, 'success');
    assert.equal(res.json.data.user.id, adminId);
    assert.equal(res.json.data.user.role, 'ADMIN');
  });

  it('forbids admin from accessing candidate-only profile route (403)', async () => {
    const res = await requestJson('GET', '/api/candidate/profile', {
      token: adminToken,
    });

    assert.equal(res.status, 403);
    assert.equal(res.json.status, 'error');
  });

  it('rejects invalid, expired, and revoked tokens on protected routes (401)', async () => {
    // Invalid token
    const invalidRes = await requestJson('GET', '/api/admin/dashboard', {
      token: 'not-a-valid-jwt',
    });
    assert.equal(invalidRes.status, 401);

    // Expired token
    const expiredToken = jwt.sign(
      {
        sub: adminId,
        role: UserRole.ADMIN,
        jti: crypto.randomUUID(),
        tv: 0,
      },
      TEST_JWT_SECRET,
      { expiresIn: -10 },
    );
    const expiredRes = await requestJson('GET', '/api/admin/dashboard', {
      token: expiredToken,
    });
    assert.equal(expiredRes.status, 401);

    // Revoked token (after logout)
    const freshLogin = await requestJson('POST', '/api/auth/login', {
      body: { email: candidateEmail, password },
    });
    assert.equal(freshLogin.status, 200);
    const freshToken = freshLogin.json.data.token as string;

    const logoutRes = await requestJson('POST', '/api/auth/logout', {
      token: freshToken,
    });
    assert.equal(logoutRes.status, 200);

    const revokedRes = await requestJson('GET', '/api/candidate/profile', {
      token: freshToken,
    });
    assert.equal(revokedRes.status, 401);
  });

  it('public registration with role ADMIN still creates CANDIDATE and cannot access admin route', async () => {
    const reg = await requestJson('POST', '/api/auth/register', {
      body: {
        name: 'Spoofed Admin',
        email: spoofedAdminEmail,
        password,
        role: 'ADMIN',
      },
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.json.data.user.role, 'CANDIDATE');

    const loginRes = await requestJson('POST', '/api/auth/login', {
      body: { email: spoofedAdminEmail, password },
    });
    assert.equal(loginRes.status, 200);

    const adminRes = await requestJson('GET', '/api/admin/dashboard', {
      token: loginRes.json.data.token as string,
    });
    assert.equal(adminRes.status, 403);
  });
});

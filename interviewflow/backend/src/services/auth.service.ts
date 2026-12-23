import crypto from 'node:crypto';
import { Prisma, UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';
import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { HttpError } from '../utils/httpError';
import {
  ForgotPasswordInput,
  isWithinMaxPasswordBytes,
  LoginInput,
  MAX_PASSWORD_UTF8_BYTES,
  RegisterInput,
  ResetPasswordInput,
} from '../validation/auth.validation';

const BCRYPT_ROUNDS = 12;
const RESET_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes

const assertPasswordByteLength = (password: string): void => {
  if (!isWithinMaxPasswordBytes(password)) {
    throw new HttpError(400, `Password must not exceed ${MAX_PASSWORD_UTF8_BYTES} UTF-8 bytes`);
  }
};

export const hashResetToken = (rawToken: string): string =>
  crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');

// Precomputed valid bcrypt hash used to equalize timing when a login email does not exist.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('interviewflow-timing-defense-placeholder', BCRYPT_ROUNDS);

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: Date;
  updatedAt: Date;
}

export interface LoginResult {
  token: string;
  user: {
    id: string;
    name: string;
    email: string;
    role: UserRole;
  };
}

export const registerCandidate = async (input: RegisterInput): Promise<PublicUser> => {
  assertPasswordByteLength(input.password);
  const email = input.email.trim().toLowerCase();

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });

  if (existing) {
    throw new HttpError(409, 'Email is already registered');
  }

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

  try {
    // Always hardcode UserRole.CANDIDATE; never trust role from public registration input.
    return await prisma.user.create({
      data: {
        name: input.name.trim(),
        email,
        passwordHash,
        role: UserRole.CANDIDATE,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new HttpError(409, 'Email is already registered');
    }
    throw error;
  }
};

export const loginUser = async (input: LoginInput): Promise<LoginResult> => {
  assertPasswordByteLength(input.password);
  const email = input.email.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      passwordHash: true,
      tokenVersion: true,
    },
  });

  const passwordToCompare = user ? user.passwordHash : DUMMY_PASSWORD_HASH;
  const isPasswordValid = await bcrypt.compare(input.password, passwordToCompare);

  if (!user || !isPasswordValid) {
    throw new HttpError(401, 'Invalid email or password');
  }

  const token = jwt.sign(
    {
      sub: user.id,
      role: user.role,
      jti: crypto.randomUUID(),
      tv: user.tokenVersion,
    },
    env.getJwtSecret(),
    {
      expiresIn: env.jwtExpiresIn as SignOptions['expiresIn'],
    },
  );

  return {
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    },
  };
};

export const logoutUser = async (params: {
  jti: string;
  userId: string;
  expiresAt: Date;
}): Promise<void> => {
  await prisma.revokedToken.upsert({
    where: { jti: params.jti },
    update: {},
    create: {
      jti: params.jti,
      userId: params.userId,
      expiresAt: params.expiresAt,
    },
  });
};

export const requestPasswordReset = async (input: ForgotPasswordInput): Promise<void> => {
  const email = input.email.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true },
  });

  if (!user) {
    // Do not reveal whether the account exists.
    return;
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashResetToken(rawToken);
  const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash,
      expiresAt,
    },
  });

  if (!env.isProduction) {
    // Development-only log to allow local testing without sending real emails.
    // Never log the stored tokenHash or expose tokens in production.
    console.info(`[Dev Password Reset] Email: ${user.email} | Token: ${rawToken} | ExpiresAt: ${expiresAt.toISOString()}`);
  }
};

export const resetPassword = async (input: ResetPasswordInput): Promise<void> => {
  assertPasswordByteLength(input.newPassword);

  const tokenHash = hashResetToken(input.token);
  const now = new Date();
  const newPasswordHash = await bcrypt.hash(input.newPassword, BCRYPT_ROUNDS);

  await prisma.$transaction(async (tx) => {
    const resetRecord = await tx.passwordResetToken.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        userId: true,
        expiresAt: true,
        usedAt: true,
      },
    });

    if (!resetRecord || resetRecord.usedAt !== null || resetRecord.expiresAt <= now) {
      throw new HttpError(400, 'Invalid or expired reset token');
    }

    // Conditional update prevents concurrent double-consumption of the same reset token.
    const consumed = await tx.passwordResetToken.updateMany({
      where: {
        id: resetRecord.id,
        usedAt: null,
        expiresAt: { gt: now },
      },
      data: { usedAt: now },
    });

    if (consumed.count !== 1) {
      throw new HttpError(400, 'Invalid or expired reset token');
    }

    // Invalidate any other unused reset tokens for this user.
    await tx.passwordResetToken.updateMany({
      where: {
        userId: resetRecord.userId,
        usedAt: null,
      },
      data: { usedAt: now },
    });

    // Update password hash and increment tokenVersion to revoke all existing access tokens.
    await tx.user.update({
      where: { id: resetRecord.userId },
      data: {
        passwordHash: newPasswordHash,
        tokenVersion: { increment: 1 },
      },
    });
  });
};

import { Prisma, UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';
import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { HttpError } from '../utils/httpError';
import {
  isWithinMaxPasswordBytes,
  LoginInput,
  MAX_PASSWORD_UTF8_BYTES,
  RegisterInput,
} from '../validation/auth.validation';

const BCRYPT_ROUNDS = 12;

const assertPasswordByteLength = (password: string): void => {
  if (!isWithinMaxPasswordBytes(password)) {
    throw new HttpError(400, `Password must not exceed ${MAX_PASSWORD_UTF8_BYTES} UTF-8 bytes`);
  }
};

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

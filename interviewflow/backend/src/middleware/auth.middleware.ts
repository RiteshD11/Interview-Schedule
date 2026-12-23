import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { HttpError } from '../utils/httpError';

export interface AuthContext {
  userId: string;
  role: UserRole;
  jti: string;
  tokenVersion: number;
  expiresAt: Date;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

interface AccessTokenPayload extends jwt.JwtPayload {
  sub: string;
  role: UserRole;
  jti: string;
  tv: number;
  exp: number;
}

const isValidPayload = (decoded: unknown): decoded is AccessTokenPayload => {
  if (!decoded || typeof decoded !== 'object') {
    return false;
  }

  const p = decoded as Record<string, unknown>;
  return (
    typeof p.sub === 'string' &&
    p.sub.length > 0 &&
    typeof p.jti === 'string' &&
    p.jti.length > 0 &&
    typeof p.tv === 'number' &&
    Number.isInteger(p.tv) &&
    typeof p.exp === 'number' &&
    (p.role === UserRole.ADMIN || p.role === UserRole.CANDIDATE)
  );
};

export const authenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new HttpError(401, 'Authentication required');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new HttpError(401, 'Authentication required');
    }

    let decoded: unknown;
    try {
      decoded = jwt.verify(token, env.getJwtSecret());
    } catch {
      throw new HttpError(401, 'Invalid or expired token');
    }

    if (!isValidPayload(decoded)) {
      throw new HttpError(401, 'Invalid or expired token');
    }

    const [revoked, user] = await Promise.all([
      prisma.revokedToken.findUnique({
        where: { jti: decoded.jti },
        select: { id: true },
      }),
      prisma.user.findUnique({
        where: { id: decoded.sub },
        select: { id: true, role: true, tokenVersion: true },
      }),
    ]);

    if (revoked || !user || user.tokenVersion !== decoded.tv) {
      throw new HttpError(401, 'Invalid or expired token');
    }

    req.auth = {
      userId: user.id,
      role: user.role,
      jti: decoded.jti,
      tokenVersion: user.tokenVersion,
      expiresAt: new Date(decoded.exp * 1000),
    };

    next();
  } catch (error) {
    next(error);
  }
};

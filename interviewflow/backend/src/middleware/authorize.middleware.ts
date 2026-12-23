import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response } from 'express';
import { HttpError } from '../utils/httpError';

/**
 * Role-based authorization middleware.
 * Must be placed AFTER `authenticate` middleware so `req.auth` is populated
 * from the verified JWT and database state. Never trusts client-supplied roles.
 */
export const authorizeRoles =
  (...allowedRoles: UserRole[]) =>
  (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new HttpError(401, 'Authentication required'));
      return;
    }

    if (!allowedRoles.includes(req.auth.role)) {
      next(new HttpError(403, 'Forbidden: insufficient permissions'));
      return;
    }

    next();
  };

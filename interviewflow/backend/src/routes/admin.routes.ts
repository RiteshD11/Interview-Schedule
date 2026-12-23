import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response, Router } from 'express';
import { authenticate } from '../middleware/auth.middleware';
import { authorizeRoles } from '../middleware/authorize.middleware';
import { HttpError } from '../utils/httpError';

const router = Router();

router.get(
  '/dashboard',
  authenticate,
  authorizeRoles(UserRole.ADMIN),
  (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      next(new HttpError(401, 'Authentication required'));
      return;
    }

    res.status(200).json({
      status: 'success',
      data: {
        message: 'Admin dashboard access granted',
        user: {
          id: req.auth.userId,
          role: req.auth.role,
        },
      },
    });
  },
);

export default router;

import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response, Router } from 'express';
import { prisma } from '../config/prisma';
import { authenticate } from '../middleware/auth.middleware';
import { authorizeRoles } from '../middleware/authorize.middleware';
import { HttpError } from '../utils/httpError';

const router = Router();

router.get(
  '/profile',
  authenticate,
  authorizeRoles(UserRole.CANDIDATE),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.auth) {
        throw new HttpError(401, 'Authentication required');
      }

      // Always identify the candidate from the verified auth context, never client input.
      const profile = await prisma.user.findUnique({
        where: { id: req.auth.userId },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      if (!profile) {
        throw new HttpError(404, 'Candidate profile not found');
      }

      res.status(200).json({
        status: 'success',
        data: { profile },
      });
    } catch (error) {
      next(error);
    }
  },
);

export default router;

import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response, Router } from 'express';
import { prisma } from '../config/prisma';
import * as bookingController from '../controllers/booking.controller';
import * as waitlistController from '../controllers/waitlist.controller';
import { authenticate } from '../middleware/auth.middleware';
import { authorizeRoles } from '../middleware/authorize.middleware';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../middleware/validate.middleware';
import { HttpError } from '../utils/httpError';
import {
  bookingIdParamSchema,
  createBookingSchema,
  listAvailableSlotsQuerySchema,
  rescheduleBookingSchema,
} from '../validation/booking.validation';
import { joinWaitlistSchema } from '../validation/waitlist.validation';

const router = Router();

// All candidate routes require authentication followed by CANDIDATE role authorization.
router.use(authenticate, authorizeRoles(UserRole.CANDIDATE));

router.get('/profile', async (req: Request, res: Response, next: NextFunction) => {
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
});

// Slot discovery
router.get(
  '/slots',
  validateQuery(listAvailableSlotsQuerySchema),
  bookingController.getAvailableSlots,
);

// Bookings management
router.post('/bookings', validateBody(createBookingSchema), bookingController.create);
router.get('/bookings', bookingController.listMine);
router.get('/bookings/:id', validateParams(bookingIdParamSchema), bookingController.getMineById);
router.post(
  '/bookings/:id/cancel',
  validateParams(bookingIdParamSchema),
  bookingController.cancel,
);
router.post(
  '/bookings/:id/reschedule',
  validateParams(bookingIdParamSchema),
  validateBody(rescheduleBookingSchema),
  bookingController.reschedule,
);

// Waitlist enrollment
router.post('/waitlist', validateBody(joinWaitlistSchema), waitlistController.enroll);

export default router;

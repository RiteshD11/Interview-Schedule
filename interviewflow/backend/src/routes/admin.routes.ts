import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response, Router } from 'express';
import * as interviewerController from '../controllers/interviewer.controller';
import * as slotController from '../controllers/slot.controller';
import { authenticate } from '../middleware/auth.middleware';
import { authorizeRoles } from '../middleware/authorize.middleware';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../middleware/validate.middleware';
import { HttpError } from '../utils/httpError';
import {
  createInterviewerSchema,
  interviewerIdParamSchema,
  updateInterviewerSchema,
} from '../validation/interviewer.validation';
import {
  createSlotSchema,
  listSlotsQuerySchema,
  slotIdParamSchema,
  updateSlotSchema,
} from '../validation/slot.validation';

const router = Router();

// All admin routes require authentication followed by ADMIN role authorization.
router.use(authenticate, authorizeRoles(UserRole.ADMIN));

router.get('/dashboard', (req: Request, res: Response, next: NextFunction) => {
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
});

// Interviewer management
router.post('/interviewers', validateBody(createInterviewerSchema), interviewerController.create);
router.get('/interviewers', interviewerController.list);
router.get(
  '/interviewers/:id',
  validateParams(interviewerIdParamSchema),
  interviewerController.getById,
);
router.patch(
  '/interviewers/:id',
  validateParams(interviewerIdParamSchema),
  validateBody(updateInterviewerSchema),
  interviewerController.update,
);
router.delete(
  '/interviewers/:id',
  validateParams(interviewerIdParamSchema),
  interviewerController.remove,
);

// Interview slot management
router.post('/slots', validateBody(createSlotSchema), slotController.create);
router.get('/slots', validateQuery(listSlotsQuerySchema), slotController.list);
router.get('/slots/:id', validateParams(slotIdParamSchema), slotController.getById);
router.patch(
  '/slots/:id',
  validateParams(slotIdParamSchema),
  validateBody(updateSlotSchema),
  slotController.update,
);
router.delete('/slots/:id', validateParams(slotIdParamSchema), slotController.remove);

export default router;

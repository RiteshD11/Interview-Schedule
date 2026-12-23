import { NextFunction, Request, Response } from 'express';
import { joinWaitlist } from '../services/waitlist.service';
import { HttpError } from '../utils/httpError';
import { JoinWaitlistInput } from '../validation/waitlist.validation';

export const enroll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.auth) {
      throw new HttpError(401, 'Authentication required');
    }

    // Always derive candidateId from verified authentication context.
    const entry = await joinWaitlist(req.auth.userId, req.body as JoinWaitlistInput);

    res.status(201).json({
      status: 'success',
      data: { waitlistEntry: entry },
    });
  } catch (error) {
    next(error);
  }
};

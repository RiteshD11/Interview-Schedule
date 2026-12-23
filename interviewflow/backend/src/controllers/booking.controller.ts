import { NextFunction, Request, Response } from 'express';
import {
  cancelCandidateBooking,
  createBooking,
  getCandidateBookingById,
  listAvailableSlots,
  listCandidateBookings,
  rescheduleCandidateBooking,
} from '../services/booking.service';
import { HttpError } from '../utils/httpError';
import {
  CreateBookingInput,
  ListAvailableSlotsQuery,
  RescheduleBookingInput,
} from '../validation/booking.validation';

const requireCandidateId = (req: Request): string => {
  if (!req.auth) {
    throw new HttpError(401, 'Authentication required');
  }
  return req.auth.userId;
};

export const getAvailableSlots = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const query = res.locals.validatedQuery as ListAvailableSlotsQuery;
    const slots = await listAvailableSlots(query);
    res.status(200).json({
      status: 'success',
      data: { slots },
    });
  } catch (error) {
    next(error);
  }
};

export const create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const candidateId = requireCandidateId(req);
    const booking = await createBooking(candidateId, req.body as CreateBookingInput);
    res.status(201).json({
      status: 'success',
      data: { booking },
    });
  } catch (error) {
    next(error);
  }
};

export const listMine = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const candidateId = requireCandidateId(req);
    const bookings = await listCandidateBookings(candidateId);
    res.status(200).json({
      status: 'success',
      data: { bookings },
    });
  } catch (error) {
    next(error);
  }
};

export const getMineById = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const candidateId = requireCandidateId(req);
    const { id } = res.locals.validatedParams as { id: string };
    const booking = await getCandidateBookingById(candidateId, id);
    res.status(200).json({
      status: 'success',
      data: { booking },
    });
  } catch (error) {
    next(error);
  }
};

export const cancel = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const candidateId = requireCandidateId(req);
    const { id } = res.locals.validatedParams as { id: string };
    const booking = await cancelCandidateBooking(candidateId, id);
    res.status(200).json({
      status: 'success',
      data: { booking },
    });
  } catch (error) {
    next(error);
  }
};

export const reschedule = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const candidateId = requireCandidateId(req);
    const { id } = res.locals.validatedParams as { id: string };
    const booking = await rescheduleCandidateBooking(
      candidateId,
      id,
      req.body as RescheduleBookingInput,
    );
    res.status(200).json({
      status: 'success',
      data: { booking },
    });
  } catch (error) {
    next(error);
  }
};

import { NextFunction, Request, Response } from 'express';
import {
  createInterviewer,
  deleteInterviewer,
  getInterviewerById,
  listInterviewers,
  updateInterviewer,
} from '../services/interviewer.service';
import {
  CreateInterviewerInput,
  UpdateInterviewerInput,
} from '../validation/interviewer.validation';

export const create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const interviewer = await createInterviewer(req.body as CreateInterviewerInput);
    res.status(201).json({
      status: 'success',
      data: { interviewer },
    });
  } catch (error) {
    next(error);
  }
};

export const list = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const interviewers = await listInterviewers();
    res.status(200).json({
      status: 'success',
      data: { interviewers },
    });
  } catch (error) {
    next(error);
  }
};

export const getById = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = res.locals.validatedParams as { id: string };
    const interviewer = await getInterviewerById(id);
    res.status(200).json({
      status: 'success',
      data: { interviewer },
    });
  } catch (error) {
    next(error);
  }
};

export const update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = res.locals.validatedParams as { id: string };
    const interviewer = await updateInterviewer(id, req.body as UpdateInterviewerInput);
    res.status(200).json({
      status: 'success',
      data: { interviewer },
    });
  } catch (error) {
    next(error);
  }
};

export const remove = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = res.locals.validatedParams as { id: string };
    await deleteInterviewer(id);
    res.status(200).json({
      status: 'success',
      message: 'Interviewer deleted successfully',
    });
  } catch (error) {
    next(error);
  }
};

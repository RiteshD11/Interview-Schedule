import { NextFunction, Request, Response } from 'express';
import {
  createSlot,
  deleteSlot,
  getSlotById,
  listSlots,
  updateSlot,
} from '../services/slot.service';
import {
  CreateSlotInput,
  ListSlotsQuery,
  UpdateSlotInput,
} from '../validation/slot.validation';

export const create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const slot = await createSlot(req.body as CreateSlotInput);
    res.status(201).json({
      status: 'success',
      data: { slot },
    });
  } catch (error) {
    next(error);
  }
};

export const list = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const query = res.locals.validatedQuery as ListSlotsQuery;
    const slots = await listSlots(query);
    res.status(200).json({
      status: 'success',
      data: { slots },
    });
  } catch (error) {
    next(error);
  }
};

export const getById = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = res.locals.validatedParams as { id: string };
    const slot = await getSlotById(id);
    res.status(200).json({
      status: 'success',
      data: { slot },
    });
  } catch (error) {
    next(error);
  }
};

export const update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = res.locals.validatedParams as { id: string };
    const slot = await updateSlot(id, req.body as UpdateSlotInput);
    res.status(200).json({
      status: 'success',
      data: { slot },
    });
  } catch (error) {
    next(error);
  }
};

export const remove = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = res.locals.validatedParams as { id: string };
    const result = await deleteSlot(id);

    if (result.action === 'cancelled') {
      res.status(200).json({
        status: 'success',
        message: 'Slot cancelled to preserve booking history',
        data: { slot: result.slot },
      });
      return;
    }

    res.status(200).json({
      status: 'success',
      message: 'Interview slot deleted successfully',
    });
  } catch (error) {
    next(error);
  }
};

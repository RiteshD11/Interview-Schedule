import { NextFunction, Request, Response } from 'express';
import { loginUser, registerCandidate } from '../services/auth.service';
import { LoginInput, RegisterInput } from '../validation/auth.validation';

export const register = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const user = await registerCandidate(req.body as RegisterInput);

    res.status(201).json({
      status: 'success',
      data: { user },
    });
  } catch (error) {
    next(error);
  }
};

export const login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const result = await loginUser(req.body as LoginInput);

    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

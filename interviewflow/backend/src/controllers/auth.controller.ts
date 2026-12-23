import { NextFunction, Request, Response } from 'express';
import {
  loginUser,
  logoutUser,
  registerCandidate,
  requestPasswordReset,
  resetPassword as resetUserPassword,
} from '../services/auth.service';
import { HttpError } from '../utils/httpError';
import {
  ForgotPasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
} from '../validation/auth.validation';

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

export const logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.auth) {
      throw new HttpError(401, 'Authentication required');
    }

    await logoutUser({
      jti: req.auth.jti,
      userId: req.auth.userId,
      expiresAt: req.auth.expiresAt,
    });

    res.status(200).json({
      status: 'success',
      message: 'Logged out successfully',
    });
  } catch (error) {
    next(error);
  }
};

export const forgotPassword = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    await requestPasswordReset(req.body as ForgotPasswordInput);

    res.status(200).json({
      status: 'success',
      message: 'If an account with that email exists, a password reset link has been sent.',
    });
  } catch (error) {
    next(error);
  }
};

export const resetPassword = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    await resetUserPassword(req.body as ResetPasswordInput);

    res.status(200).json({
      status: 'success',
      message: 'Password has been reset successfully',
    });
  } catch (error) {
    next(error);
  }
};

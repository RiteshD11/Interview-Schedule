import { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';

export interface AppError extends Error {
  statusCode?: number;
}

export const notFoundHandler = (req: Request, _res: Response, next: NextFunction): void => {
  const error: AppError = new Error(`Route not found: ${req.method} ${req.originalUrl}`);
  error.statusCode = 404;
  next(error);
};

export const errorHandler = (
  err: AppError,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void => {
  const statusCode = err.statusCode ?? 500;
  const isPrismaError = err.name.startsWith('PrismaClient');
  const message =
    statusCode === 500 && (env.isProduction || isPrismaError)
      ? 'Internal server error'
      : err.message || 'Internal server error';

  if (statusCode >= 500) {
    console.error('[Error]', err);
  }

  res.status(statusCode).json({
    status: 'error',
    message,
    ...(env.isProduction || isPrismaError ? {} : { stack: err.stack }),
  });
};

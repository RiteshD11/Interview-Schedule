import { NextFunction, Request, Response } from 'express';
import { ZodTypeAny } from 'zod';

const formatIssues = (issues: { path: PropertyKey[]; message: string }[]) =>
  issues.map((issue) => ({
    field: issue.path.join('.'),
    message: issue.message,
  }));

export const validateBody =
  (schema: ZodTypeAny) =>
  (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      res.status(400).json({
        status: 'error',
        message: 'Validation failed',
        errors: formatIssues(result.error.issues),
      });
      return;
    }

    req.body = result.data;
    next();
  };

export const validateParams =
  (schema: ZodTypeAny) =>
  (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.params);

    if (!result.success) {
      res.status(400).json({
        status: 'error',
        message: 'Validation failed',
        errors: formatIssues(result.error.issues),
      });
      return;
    }

    res.locals.validatedParams = result.data;
    next();
  };

export const validateQuery =
  (schema: ZodTypeAny) =>
  (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.query);

    if (!result.success) {
      res.status(400).json({
        status: 'error',
        message: 'Validation failed',
        errors: formatIssues(result.error.issues),
      });
      return;
    }

    res.locals.validatedQuery = result.data;
    next();
  };

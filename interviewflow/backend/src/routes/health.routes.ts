import { Request, Response, Router } from 'express';
import { checkDatabaseConnection } from '../config/prisma';

const router = Router();

router.get('/', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'success',
    message: 'InterviewFlow API is running',
  });
});

router.get('/db', async (_req: Request, res: Response) => {
  const isConnected = await checkDatabaseConnection();

  if (!isConnected) {
    res.status(503).json({
      status: 'error',
      database: 'disconnected',
    });
    return;
  }

  res.status(200).json({
    status: 'success',
    database: 'connected',
  });
});

export default router;

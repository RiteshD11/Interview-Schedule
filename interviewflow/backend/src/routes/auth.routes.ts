import { Router } from 'express';
import { login, register } from '../controllers/auth.controller';
import { loginRateLimiter } from '../middleware/rateLimit.middleware';
import { validateBody } from '../middleware/validate.middleware';
import { loginSchema, registerSchema } from '../validation/auth.validation';

const router = Router();

router.post('/register', validateBody(registerSchema), register);
router.post('/login', loginRateLimiter, validateBody(loginSchema), login);

export default router;

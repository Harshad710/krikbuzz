import { Router } from 'express';
import { postLogin, postSignup } from '../controllers/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

const authLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  keyFn: (req) => req.ip || 'unknown',
  message: 'Too many auth requests, please try again later',
});

const router = Router();
router.post('/signup', authLimiter, postSignup);
router.post('/login', authLimiter, postLogin);

export default router;

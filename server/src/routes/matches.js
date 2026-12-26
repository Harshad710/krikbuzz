import { Router } from 'express';
import { postAsk } from '../controllers/ask.js';
import { getChats, postChat } from '../controllers/chat.js';
import { getMatchBalls, getMatches, postSimulate } from '../controllers/matches.js';
import {
  getMatchLeaderboard,
  getMyPredictions,
  postPrediction,
} from '../controllers/predictions.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

const chatLimiter = createRateLimiter({
  windowMs: 10_000,
  max: 5,
  keyFn: (req) => req.user?.id || req.ip || 'unknown',
  message: 'Too many chat messages, please slow down',
});

const askLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 10,
  keyFn: (req) => req.user?.id || req.ip || 'unknown',
  message: 'Too many questions, please try again in a minute',
});

const router = Router();
router.get('/', getMatches);
router.get('/:id/balls', getMatchBalls);
router.get('/:id/leaderboard', getMatchLeaderboard);
router.get('/:id/chat', getChats);
router.post('/:id/chat', requireAuth, chatLimiter, postChat);
router.post('/:id/ask', requireAuth, askLimiter, postAsk);
router.get('/:id/predictions/me', requireAuth, getMyPredictions);
router.post('/:id/predictions', requireAuth, postPrediction);
router.post('/:id/simulate', requireAuth, requireRole('admin'), postSimulate);

export default router;

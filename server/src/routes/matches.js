import { Router } from 'express';
import { getMatchBalls, getMatches, postSimulate } from '../controllers/matches.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();
router.get('/', getMatches);
router.get('/:id/balls', getMatchBalls);
router.post('/:id/simulate', requireAuth, requireRole('admin'), postSimulate);

export default router;

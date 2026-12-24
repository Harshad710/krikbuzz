import { Router } from 'express';
import { getMatchBalls, getMatches } from '../controllers/matches.js';

const router = Router();
router.get('/', getMatches);
router.get('/:id/balls', getMatchBalls);

export default router;

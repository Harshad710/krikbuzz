import { z } from 'zod';
import { getBallsSince, listMatches } from '../services/matchService.js';

const ballsQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
});

const matchIdParamSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

export async function getMatches(_req, res, next) {
  try {
    const matches = await listMatches();
    res.json({ matches });
  } catch (err) {
    next(err);
  }
}

export async function getMatchBalls(req, res, next) {
  const paramResult = matchIdParamSchema.safeParse(req.params);
  if (!paramResult.success) {
    return res.status(400).json({ error: 'Invalid match id' });
  }

  const queryResult = ballsQuerySchema.safeParse(req.query);
  if (!queryResult.success) {
    return res.status(400).json({ error: 'Invalid since parameter' });
  }

  try {
    const data = await getBallsSince(paramResult.data.id, queryResult.data.since);
    res.json(data);
  } catch (err) {
    next(err);
  }
}

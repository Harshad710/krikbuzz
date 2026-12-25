import { z } from 'zod';
import {
  getBallsSince,
  listMatches,
  matchExists,
  stepMatch,
} from '../services/matchService.js';
import { randomDelivery } from '../sim/simulator.js';

const ballsQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
});

const matchIdParamSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

const deliverySchema = z
  .object({
    runsBat: z.number().int().min(0).max(6).optional(),
    extras: z.number().int().min(0).max(5).optional(),
    extraType: z.enum(['wide', 'noball', 'bye', 'legbye']).nullable().optional(),
    wicket: z.boolean().optional(),
  })
  .optional();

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

export async function postSimulate(req, res, next) {
  const paramResult = matchIdParamSchema.safeParse(req.params);
  if (!paramResult.success) {
    return res.status(400).json({ error: 'Invalid match id' });
  }

  const bodyResult = deliverySchema.safeParse(
    req.body && Object.keys(req.body).length > 0 ? req.body : undefined
  );
  if (!bodyResult.success) {
    return res.status(400).json({ error: 'Invalid delivery payload' });
  }

  try {
    const matchId = paramResult.data.id;
    if (!(await matchExists(matchId))) {
      return res.status(404).json({ error: 'Match not found' });
    }

    const delivery = bodyResult.data ?? randomDelivery();
    const result = await stepMatch(matchId, delivery);
    if (!result) {
      return res.status(409).json({ error: 'Delivery conflict, retry' });
    }

    req.app.locals.broadcastBall?.(matchId, result.ball);
    return res.json({
      ball: result.ball,
      score: result.ball.scoreAfter,
      inningsEnded: result.inningsEnded,
      reason: result.reason,
    });
  } catch (err) {
    return next(err);
  }
}

import { z } from 'zod';
import {
  getLeaderboard,
  getUserPredictions,
  placePrediction,
} from '../services/predictionService.js';

const matchIdParamSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

const predictionBodySchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

export async function postPrediction(req, res, next) {
  const paramResult = matchIdParamSchema.safeParse(req.params);
  if (!paramResult.success) {
    return res.status(400).json({ error: 'Invalid match id' });
  }

  const bodyResult = predictionBodySchema.safeParse(req.body);
  if (!bodyResult.success) {
    return res.status(400).json({ error: 'Invalid prediction input' });
  }

  try {
    const prediction = await placePrediction({
      matchId: paramResult.data.id,
      userId: req.user.id,
      ...bodyResult.data,
    });
    return res.status(201).json({ prediction });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
}

export async function getMyPredictions(req, res, next) {
  const paramResult = matchIdParamSchema.safeParse(req.params);
  if (!paramResult.success) {
    return res.status(400).json({ error: 'Invalid match id' });
  }

  try {
    const predictions = await getUserPredictions(paramResult.data.id, req.user.id);
    return res.json({ predictions });
  } catch (err) {
    return next(err);
  }
}

export async function getMatchLeaderboard(req, res, next) {
  const paramResult = matchIdParamSchema.safeParse(req.params);
  if (!paramResult.success) {
    return res.status(400).json({ error: 'Invalid match id' });
  }

  try {
    const leaderboard = await getLeaderboard(paramResult.data.id);
    return res.json({ leaderboard });
  } catch (err) {
    return next(err);
  }
}

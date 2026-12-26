import { z } from 'zod';
import { askMatch } from '../services/askService.js';

const matchIdParamSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

const askBodySchema = z.object({
  question: z.string().trim().min(1).max(200),
});

export async function postAsk(req, res, next) {
  const paramResult = matchIdParamSchema.safeParse(req.params);
  if (!paramResult.success) {
    return res.status(400).json({ error: 'Invalid match id' });
  }

  const bodyResult = askBodySchema.safeParse(req.body);
  if (!bodyResult.success) {
    return res.status(400).json({ error: 'Question must be 1 to 200 characters' });
  }

  try {
    const { answer } = await askMatch({
      matchId: paramResult.data.id,
      question: bodyResult.data.question,
    });
    return res.json({ answer });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
}

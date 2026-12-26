import { z } from 'zod';
import { getRecentChats, postChatMessage } from '../services/chatService.js';

const matchIdParamSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

const chatBodySchema = z.object({
  text: z.string().trim().min(1).max(300),
});

export async function getChats(req, res, next) {
  const paramResult = matchIdParamSchema.safeParse(req.params);
  if (!paramResult.success) {
    return res.status(400).json({ error: 'Invalid match id' });
  }

  try {
    const messages = await getRecentChats(paramResult.data.id, 30);
    return res.json({ messages });
  } catch (err) {
    return next(err);
  }
}

export async function postChat(req, res, next) {
  const paramResult = matchIdParamSchema.safeParse(req.params);
  if (!paramResult.success) {
    return res.status(400).json({ error: 'Invalid match id' });
  }

  const bodyResult = chatBodySchema.safeParse(req.body);
  if (!bodyResult.success) {
    return res.status(400).json({ error: 'Message must be 1 to 300 characters' });
  }

  try {
    const message = await postChatMessage({
      matchId: paramResult.data.id,
      user: req.user,
      text: bodyResult.data.text,
    });
    req.app.locals.broadcastChat?.(paramResult.data.id, message);
    return res.status(201).json({ message });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
}

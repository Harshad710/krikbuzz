import http from 'node:http';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';

vi.mock('../src/providers/llm.js', () => ({
  generate: vi.fn(),
}));

import app from '../src/app.js';
import { Chat } from '../src/models/chat.js';
import { Match } from '../src/models/match.js';
import { User } from '../src/models/user.js';
import { generate } from '../src/providers/llm.js';
import { DEMO_MATCH_ID, ensureMatch, stepMatch } from '../src/services/matchService.js';
import { createWsHub } from '../src/ws/hub.js';

let mongod;

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-chat-secret';
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await User.init();
  await Chat.init();
}, 30000);

afterAll(async () => {
  delete app.locals.broadcastChat;
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  vi.clearAllMocks();
  generate.mockResolvedValue('ALLOW');
  await User.deleteMany({});
  await Match.deleteMany({});
  await Chat.deleteMany({});
  app.locals.broadcastChat = vi.fn();
});

async function signupUser(email, name) {
  const res = await request(app).post('/api/auth/signup').send({
    email,
    password: 'password123',
    name,
  });
  return { token: res.body.token, user: res.body.user };
}

describe('chat API, moderation, rate limit, and WS broadcast', () => {
  it('returns 429 on the 6th message within 10s for the same user', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const { token } = await signupUser('spam@example.com', 'Spammer');

    for (let i = 1; i <= 5; i++) {
      const res = await request(app)
        .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${token}`)
        .send({ text: `Go team ${i}!` });
      expect(res.status).toBe(201);
    }

    const sixth = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'One too many' });
    expect(sixth.status).toBe(429);
    expect(app.locals.broadcastChat).toHaveBeenCalledTimes(5);
  });

  it('blocks abusive messages via local blocklist and LLM moderation with 422', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const { token } = await signupUser('mod@example.com', 'ModUser');

    // Local Hindi/Hinglish blocklist hits first without calling LLM
    const localBlocked = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'you are a chutiya' });
    expect(localBlocked.status).toBe(422);
    expect(generate).not.toHaveBeenCalled();

    // LLM blocks subtle abuse
    generate.mockResolvedValueOnce('BLOCK');
    const llmBlocked = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'subtle hate message' });
    expect(llmBlocked.status).toBe(422);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(app.locals.broadcastChat).not.toHaveBeenCalled();
  });

  it('still applies blocklist when LLM is down (returns null)', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const { token } = await signupUser('down@example.com', 'DownUser');
    generate.mockResolvedValue(null);

    const blocked = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'what a shit call' });
    expect(blocked.status).toBe(422);

    const allowed = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Great shot!' });
    expect(allowed.status).toBe(201);
    expect(allowed.body.message.text).toBe('Great shot!');
    expect(app.locals.broadcastChat).toHaveBeenCalledTimes(1);
  });

  it('broadcasts {type:"chat"} without affecting ball lastSentSeq', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    await stepMatch(DEMO_MATCH_ID, { runsBat: 1 });
    const { token } = await signupUser('ws@example.com', 'FanWS');

    const server = http.createServer(app);
    const hub = createWsHub({ server });
    app.locals.broadcastChat = (matchId, msg) => hub.broadcastChat(matchId, msg);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;

    try {
      const messages = [];
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${DEMO_MATCH_ID}&since=0`);
      ws.on('message', (d) => messages.push(JSON.parse(d.toString())));
      await new Promise((r) => ws.once('open', r));

      // Wait for replayed ball 1
      await new Promise((r) => setTimeout(r, 80));

      const res = await request(app)
        .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${token}`)
        .send({ text: 'Come on Mumbai!' });
      expect(res.status).toBe(201);

      // Emit ball 2 after chat
      const b2 = await stepMatch(DEMO_MATCH_ID, { runsBat: 4 });
      hub.broadcastBall(DEMO_MATCH_ID, b2.ball);

      await new Promise((r) => setTimeout(r, 80));

      const balls = messages.filter((m) => m.type === 'ball');
      const chats = messages.filter((m) => m.type === 'chat');
      expect(balls.map((b) => b.seq)).toEqual([1, 2]);
      expect(chats).toHaveLength(1);
      expect(chats[0].text).toBe('Come on Mumbai!');
      expect(chats[0].name).toBe('FanWS');

      ws.close();
    } finally {
      await hub.close();
      await new Promise((r) => server.close(r));
    }
  });

  it('returns the last 30 chat messages on GET /api/matches/:id/chat', async () => {
    const match = await ensureMatch(DEMO_MATCH_ID);
    const { user } = await signupUser('hist@example.com', 'Hist');

    const docs = [];
    for (let i = 1; i <= 35; i++) {
      docs.push({
        matchId: match._id,
        userId: user.id,
        name: user.name,
        text: `msg ${i}`,
      });
    }
    await Chat.insertMany(docs);

    const res = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/chat`);
    expect(res.status).toBe(200);
    expect(res.body.messages).toHaveLength(30);
    expect(res.body.messages[0].text).toBe('msg 6');
    expect(res.body.messages[29].text).toBe('msg 35');
  });
});

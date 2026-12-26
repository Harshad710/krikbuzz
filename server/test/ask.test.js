import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/providers/llm.js', () => ({
  generate: vi.fn(),
}));

import app from '../src/app.js';
import { Ball } from '../src/models/ball.js';
import { Match } from '../src/models/match.js';
import { Prediction } from '../src/models/prediction.js';
import { User } from '../src/models/user.js';
import { generate } from '../src/providers/llm.js';
import { REFUSAL_MESSAGE } from '../src/services/askService.js';
import { DEMO_MATCH_ID, ensureMatch, stepMatch } from '../src/services/matchService.js';

let mongod;

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-ask-secret';
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await User.init();
  await Ball.init();
  await Prediction.init();
}, 30000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  vi.clearAllMocks();
  generate.mockResolvedValue(null);
  await User.deleteMany({});
  await Match.deleteMany({});
  await Ball.deleteMany({});
  await Prediction.deleteMany({});
});

async function signup(email, name) {
  const res = await request(app).post('/api/auth/signup').send({
    email,
    password: 'password123',
    name,
  });
  return { token: res.body.token, user: res.body.user };
}

describe('POST /api/matches/:id/ask and deploy hardening', () => {
  it('requires auth and answers factual regex queries for current cycle only', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const { token, user } = await signup('ask1@example.com', 'Asha');

    const unauth = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/ask`)
      .send({ question: 'What is the score?' });
    expect(unauth.status).toBe(401);

    // Seed a ball from cycle 1 that should NOT pollute cycle 2 stats
    await stepMatch(DEMO_MATCH_ID, { runsBat: 4 });
    const match = await Match.findById(DEMO_MATCH_ID);
    await Match.updateOne(
      { _id: DEMO_MATCH_ID },
      { $set: { cycle: 2, innings: 1, state: { ...match.state, cycle: 2, runs: 0, wickets: 0, legalBalls: 0, overStarted: false } } }
    );
    await stepMatch(DEMO_MATCH_ID, { runsBat: 6 }); // striker A Sharma
    await stepMatch(DEMO_MATCH_ID, { wicket: true }); // bowler B Kumar
    await Prediction.create({
      matchId: DEMO_MATCH_ID,
      cycle: 2,
      innings: 1,
      over: 1,
      userId: user.id,
      bucket: '6-10',
      points: 10,
    });

    const ask = (question) =>
      request(app)
        .post(`/api/matches/${DEMO_MATCH_ID}/ask`)
        .set('Authorization', `Bearer ${token}`)
        .send({ question });

    // LLM is down (returns null), regex must still work
    expect((await ask('What is the score?')).body.answer).toContain('6/1');
    expect((await ask('What is the run rate?')).body.answer).toContain('18.00');
    expect((await ask('How many overs bowled?')).body.answer).toContain('0.2');
    expect((await ask('How many wickets fell?')).body.answer).toContain('1 wicket');
    expect((await ask('Who is the top scorer?')).body.answer).toContain('A Sharma');
    expect((await ask('How many runs has A Sharma made?')).body.answer).toContain('6 runs');
    expect((await ask('Who is the best bowler?')).body.answer).toContain('B Kumar');
    expect((await ask('What happened in the last over?')).body.answer).toContain('6 runs, 1 wicket');
    expect((await ask('Show leaderboard')).body.answer).toContain('Asha (10 pts)');
    expect(generate).not.toHaveBeenCalled();
  });

  it('uses LLM classifier as fallback, validates player name, and refuses predictions', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const { token } = await signup('ask2@example.com', 'Ravi');
    await stepMatch(DEMO_MATCH_ID, { runsBat: 4 });

    const ask = (question) =>
      request(app)
        .post(`/api/matches/${DEMO_MATCH_ID}/ask`)
        .set('Authorization', `Bearer ${token}`)
        .send({ question });

    // Prediction refused without calling LLM
    const pred = await ask('Who will win this match?');
    expect(pred.status).toBe(200);
    expect(pred.body.answer).toBe(REFUSAL_MESSAGE);
    expect(generate).not.toHaveBeenCalled();

    // Ambiguous phrasing falls back to LLM classifier
    generate.mockResolvedValueOnce(JSON.stringify({ query: 'batter_runs', player: 'A Sharma' }));
    const fb = await ask('Tell me how the opener is doing');
    expect(fb.status).toBe(200);
    expect(fb.body.answer).toContain('A Sharma');
    expect(fb.body.answer).toContain('4 runs');

    // Invalid player from LLM is refused
    generate.mockResolvedValueOnce(JSON.stringify({ query: 'batter_runs', player: 'Fake Player' }));
    const badPlayer = await ask('How is the mystery guy doing?');
    expect(badPlayer.body.answer).toBe(REFUSAL_MESSAGE);
  });

  it('rate limits ask to 10 requests per minute per user', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const { token } = await signup('asklimit@example.com', 'Limit');

    for (let i = 0; i < 10; i++) {
      const res = await request(app)
        .post(`/api/matches/${DEMO_MATCH_ID}/ask`)
        .set('Authorization', `Bearer ${token}`)
        .send({ question: 'score' });
      expect(res.status).toBe(200);
    }

    const eleventh = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/ask`)
      .set('Authorization', `Bearer ${token}`)
      .send({ question: 'score' });
    expect(eleventh.status).toBe(429);
  });

  it('sets trust proxy 1 and helmet CSP allowing same-origin WebSocket', async () => {
    expect(app.get('trust proxy')).toBe(1);
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    const csp = res.headers['content-security-policy'] ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain('ws:');
    expect(csp).toContain('wss:');
  });
});

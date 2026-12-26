import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { Ball } from '../src/models/ball.js';
import { Match } from '../src/models/match.js';
import { Prediction } from '../src/models/prediction.js';
import { User } from '../src/models/user.js';
import { DEMO_MATCH_ID, ensureMatch, stepMatch } from '../src/services/matchService.js';
import {
  calculatePoints,
  placePrediction,
  scoreOverPredictions,
  scorePendingPredictions,
} from '../src/services/predictionService.js';

let mongod;

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-pred-secret';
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
  await User.deleteMany({});
  await Match.deleteMany({});
  await Ball.deleteMany({});
  await Prediction.deleteMany({});
});

async function createUserAndToken(email, name) {
  const res = await request(app).post('/api/auth/signup').send({
    email,
    password: 'password123',
    name,
  });
  return { token: res.body.token, user: res.body.user };
}

describe('predictions and leaderboard', () => {
  it('accepts nextOver, rejects duplicates, wrong over, and locked over with 409', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const { token } = await createUserAndToken('p1@example.com', 'Asha');

    // Wrong over (over 2 when over 1 has not started)
    const wrong = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(wrong.status).toBe(409);

    // Valid prediction for over 1
    const ok = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(ok.status).toBe(201);
    expect(ok.body.prediction.cycle).toBe(1);
    expect(ok.body.prediction.points).toBeNull();

    // Duplicate for over 1
    const dup = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(dup.status).toBe(409);

    // Even a wide locks over 1
    await stepMatch(DEMO_MATCH_ID, { extraType: 'wide', extras: 1 });
    const { token: token2 } = await createUserAndToken('p2@example.com', 'Vikram');
    const locked = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${token2}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(locked.status).toBe(409);
  });

  it('serializes concurrent prediction and stepMatch in the same queue', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const { user } = await createUserAndToken('conc@example.com', 'Dev');

    // Start stepMatch first, then prediction for over 1; prediction must see over 1 locked.
    const [stepResult, predResult] = await Promise.allSettled([
      stepMatch(DEMO_MATCH_ID, { runsBat: 1 }),
      placePrediction({
        matchId: DEMO_MATCH_ID,
        userId: user.id,
        innings: 1,
        over: 1,
        bucket: '0-5',
      }),
    ]);

    expect(stepResult.status).toBe('fulfilled');
    expect(predResult.status).toBe('rejected');
    expect(predResult.reason.status).toBe(409);
  });

  it('scores 10 exact, 3 adjacent, 0 far including extras and is idempotent', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const uExact = await createUserAndToken('exact@example.com', 'Exact');
    const uAdj = await createUserAndToken('adj@example.com', 'Adj');
    const uFar = await createUserAndToken('far@example.com', 'Far');

    await placePrediction({ matchId: DEMO_MATCH_ID, userId: uExact.user.id, innings: 1, over: 1, bucket: '6-10' });
    await placePrediction({ matchId: DEMO_MATCH_ID, userId: uAdj.user.id, innings: 1, over: 1, bucket: '0-5' });
    // Over 1 runs: 1 (wide) + 4 (bat) + 2 (noball + 1) + 0 + 0 + 0 + 0 = 7 runs -> bucket '6-10'
    await stepMatch(DEMO_MATCH_ID, { extraType: 'wide', extras: 1 });
    await stepMatch(DEMO_MATCH_ID, { runsBat: 4 });
    await stepMatch(DEMO_MATCH_ID, { extraType: 'noball', extras: 1, runsBat: 1 });
    await stepMatch(DEMO_MATCH_ID, { runsBat: 0 });
    await stepMatch(DEMO_MATCH_ID, { runsBat: 0 });
    await stepMatch(DEMO_MATCH_ID, { runsBat: 0 });
    await stepMatch(DEMO_MATCH_ID, { runsBat: 0 });

    // Add a 'far' prediction via direct insert for testing 0-point branch on 11+
    await Prediction.create({
      matchId: DEMO_MATCH_ID,
      cycle: 1,
      innings: 1,
      over: 1,
      userId: uFar.user.id,
      bucket: '11+',
      points: null,
    });
    await scoreOverPredictions(DEMO_MATCH_ID, 1, 1, 1);

    // Running again must be a no-op
    expect(await scoreOverPredictions(DEMO_MATCH_ID, 1, 1, 1)).toBe(0);

    const exactDoc = await Prediction.findOne({ userId: uExact.user.id }).lean();
    const adjDoc = await Prediction.findOne({ userId: uAdj.user.id }).lean();
    const farDoc = await Prediction.findOne({ userId: uFar.user.id }).lean();
    expect(exactDoc.points).toBe(10);
    expect(adjDoc.points).toBe(3);
    expect(farDoc.points).toBe(3);
    expect(calculatePoints('11+', 3)).toBe(0);
    expect(calculatePoints('0-5', 14)).toBe(0);

    // Public leaderboard: sorted descending, name only, no email
    const lb = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/leaderboard`);
    expect(lb.status).toBe(200);
    expect(lb.body.leaderboard).toEqual([
      { userId: uExact.user.id, name: 'Exact', points: 10 },
      { userId: uAdj.user.id, name: 'Adj', points: 3 },
      { userId: uFar.user.id, name: 'Far', points: 3 },
    ]);
    for (const row of lb.body.leaderboard) {
      expect(row.email).toBeUndefined();
    }
  });

  it('scores short over on early innings end and voids later unplayed overs', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const { user } = await createUserAndToken('short@example.com', 'Mira');

    await placePrediction({ matchId: DEMO_MATCH_ID, userId: user.id, innings: 1, over: 1, bucket: '6-10' });
    // Simulate a prediction for an unplayed later over in innings 1
    await Prediction.create({
      matchId: DEMO_MATCH_ID,
      cycle: 1,
      innings: 1,
      over: 5,
      userId: user.id,
      bucket: '0-5',
      points: null,
    });

    await stepMatch(DEMO_MATCH_ID, { runsBat: 6 });
    for (let i = 0; i < 10; i++) {
      await stepMatch(DEMO_MATCH_ID, { wicket: true });
    }

    const over1 = await Prediction.findOne({ userId: user.id, over: 1 }).lean();
    const over5 = await Prediction.findOne({ userId: user.id, over: 5 }).lean();
    expect(over1.points).toBe(10);
    expect(over5.points).toBe(0);
  });

  it('assigns next cycle when predicting innings 1 over 1 during innings 2 over 20', async () => {
    const match = await ensureMatch(DEMO_MATCH_ID);
    const { user } = await createUserAndToken('cyc@example.com', 'Kiran');

    // Position match in cycle 1, innings 2, over 20 already started (legalBalls: 114, overStarted: true)
    await Match.updateOne(
      { _id: DEMO_MATCH_ID },
      {
        $set: {
          cycle: 1,
          innings: 2,
          state: {
            ...match.state,
            cycle: 1,
            innings: 2,
            legalBalls: 114,
            overStarted: true,
            target: 500,
          },
        },
      }
    );

    const pred = await placePrediction({
      matchId: DEMO_MATCH_ID,
      userId: user.id,
      innings: 1,
      over: 1,
      bucket: '0-5',
    });
    expect(pred.cycle).toBe(2);
    expect(pred.innings).toBe(1);
    expect(pred.over).toBe(1);

    // Finish over 20 of innings 2 -> advances to cycle 2, innings 1, over 1
    for (let i = 0; i < 6; i++) {
      await stepMatch(DEMO_MATCH_ID, { runsBat: 0 });
    }
    // Play over 1 of cycle 2 (total 4 runs -> '0-5')
    await stepMatch(DEMO_MATCH_ID, { runsBat: 4 });
    for (let i = 0; i < 5; i++) {
      await stepMatch(DEMO_MATCH_ID, { runsBat: 0 });
    }

    const scored = await Prediction.findById(pred._id).lean();
    expect(scored.points).toBe(10);
  });

  it('still returns saved ball if scoring fails, then scores on restart', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const { user } = await createUserAndToken('fail@example.com', 'Neha');

    await placePrediction({ matchId: DEMO_MATCH_ID, userId: user.id, innings: 1, over: 1, bucket: '0-5' });
    for (let i = 0; i < 5; i++) {
      await stepMatch(DEMO_MATCH_ID, { runsBat: 0 });
    }

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const updateSpy = vi
      .spyOn(Prediction, 'updateMany')
      .mockRejectedValueOnce(new Error('DB scoring hiccup'));

    // 6th ball completes the over; scoring fails, yet stepMatch must succeed
    const result = await stepMatch(DEMO_MATCH_ID, { runsBat: 2 });
    expect(result).not.toBeNull();
    expect(result.ball.seq).toBe(6);
    expect(errSpy).toHaveBeenCalled();

    updateSpy.mockRestore();
    errSpy.mockRestore();

    // Still unscored in DB
    const before = await Prediction.findOne({ userId: user.id }).lean();
    expect(before.points).toBeNull();

    // Restart recovery scores it
    await scorePendingPredictions(DEMO_MATCH_ID);
    const after = await Prediction.findOne({ userId: user.id }).lean();
    expect(after.points).toBe(10);
  });
});

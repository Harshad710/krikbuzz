import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import app from '../src/app.js';
import { applyDelivery } from '../src/engine/scoring.js';
import { Ball } from '../src/models/ball.js';
import { Match } from '../src/models/match.js';
import {
  DEMO_MATCH_ID,
  ensureMatch,
  getNextOver,
  pruneOldCycles,
  stepMatch,
} from '../src/services/matchService.js';

let mongod;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Ball.init();
}, 30000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Match.deleteMany({});
  await Ball.deleteMany({});
});

describe('matches API and simulator persistence', () => {
  it('returns match summary with nextOver and balls since seq', async () => {
    await ensureMatch(DEMO_MATCH_ID);

    let res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(res.body.matches).toHaveLength(1);
    const initial = res.body.matches[0];
    expect(initial.id).toBe(DEMO_MATCH_ID);
    expect(initial.overs).toBe('0.0');
    expect(initial.runRate).toBe(0);
    expect(initial.score.runs).toBe(0);
    expect(initial.nextOver).toEqual({ innings: 1, over: 1 });

    // First delivery (even a wide) starts over 1, so nextOver becomes over 2
    await stepMatch(DEMO_MATCH_ID, { extraType: 'wide', extras: 1 });
    await stepMatch(DEMO_MATCH_ID, { runsBat: 4 });

    res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(res.body.matches[0].score.runs).toBe(5);
    expect(res.body.matches[0].overs).toBe('0.1');
    expect(res.body.matches[0].nextOver).toEqual({ innings: 1, over: 2 });

    const ballsRes = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/balls?since=1`);
    expect(ballsRes.status).toBe(200);
    expect(ballsRes.body.balls).toHaveLength(1);
    expect(ballsRes.body.balls[0].seq).toBe(2);
    expect(ballsRes.body.balls[0].runsBat).toBe(4);

    const badRes = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/balls?since=-1`);
    expect(badRes.status).toBe(400);
  });

  it('enforces unique index on (matchId, seq)', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    await stepMatch(DEMO_MATCH_ID, { runsBat: 1 });

    await expect(
      Ball.create({
        matchId: DEMO_MATCH_ID,
        seq: 1,
        cycle: 1,
        innings: 1,
        over: 1,
        ballInOver: 1,
        striker: 'A Sharma',
        bowler: 'B Kumar',
        runsBat: 0,
        extras: 0,
        extraType: null,
        wicket: false,
        scoreAfter: { runs: 0, wickets: 0, legalBalls: 1, overs: '0.1', runRate: 0 },
      })
    ).rejects.toThrow();
  });

  it('recovers if a ball was saved but Match state was not updated', async () => {
    const match = await ensureMatch(DEMO_MATCH_ID);
    const { ball } = applyDelivery(match.state, { runsBat: 6 });

    // Simulate crash right after Ball.create and before Match.updateOne
    await Ball.create({
      matchId: DEMO_MATCH_ID,
      seq: 1,
      cycle: ball.cycle,
      innings: ball.innings,
      over: ball.over,
      ballInOver: ball.ballInOver,
      striker: ball.striker,
      bowler: ball.bowler,
      runsBat: ball.runsBat,
      extras: ball.extras,
      extraType: ball.extraType,
      wicket: ball.wicket,
      scoreAfter: ball.scoreAfter,
    });

    const recovered = await ensureMatch(DEMO_MATCH_ID);
    expect(recovered.lastSeq).toBe(1);
    expect(recovered.state.runs).toBe(6);
    expect(recovered.state.legalBalls).toBe(1);
    expect(recovered.state.overStarted).toBe(true);

    const next = await stepMatch(DEMO_MATCH_ID, { runsBat: 2 });
    expect(next.ball.seq).toBe(2);
    expect(next.state.runs).toBe(8);
  });

  it('prunes balls older than the last 10 cycles', async () => {
    const docs = [];
    for (let cycle = 1; cycle <= 12; cycle++) {
      docs.push({
        matchId: DEMO_MATCH_ID,
        seq: cycle,
        cycle,
        innings: 1,
        over: 1,
        ballInOver: 1,
        striker: 'A Sharma',
        bowler: 'B Kumar',
        runsBat: 1,
        extras: 0,
        extraType: null,
        wicket: false,
        scoreAfter: { runs: 1, wickets: 0, legalBalls: 1, overs: '0.1', runRate: 6 },
      });
    }
    await Ball.insertMany(docs);

    const deleted = await pruneOldCycles(DEMO_MATCH_ID, 12, 10);
    expect(deleted).toBe(2);
    const remaining = await Ball.find({ matchId: DEMO_MATCH_ID }).sort({ cycle: 1 }).lean();
    expect(remaining.map((b) => b.cycle)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('computes nextOver accurately at over and innings boundaries', () => {
    expect(getNextOver({ innings: 1, legalBalls: 0, overStarted: false })).toEqual({
      innings: 1,
      over: 1,
    });
    expect(getNextOver({ innings: 1, legalBalls: 0, overStarted: true })).toEqual({
      innings: 1,
      over: 2,
    });
    expect(getNextOver({ innings: 1, legalBalls: 6, overStarted: false })).toEqual({
      innings: 1,
      over: 2,
    });
    expect(getNextOver({ innings: 1, legalBalls: 114, overStarted: true })).toEqual({
      innings: 2,
      over: 1,
    });
    expect(getNextOver({ innings: 2, legalBalls: 114, overStarted: true })).toEqual({
      innings: 1,
      over: 1,
    });
  });
});

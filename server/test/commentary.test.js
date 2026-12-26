import http from 'node:http';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { Ball } from '../src/models/ball.js';
import { Match } from '../src/models/match.js';
import {
  COMMENTARY_TIMEOUT_MS,
  enrichOverCommentary,
  hasInventedNumber,
  templateLine,
} from '../src/services/commentaryService.js';
import {
  DEMO_MATCH_ID,
  ensureMatch,
  setOverCompleteHandler,
  stepMatch,
} from '../src/services/matchService.js';
import { createWsHub } from '../src/ws/hub.js';

let mongod;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Ball.init();
}, 30000);

afterAll(async () => {
  setOverCompleteHandler(null);
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  setOverCompleteHandler(null);
  await Match.deleteMany({});
  await Ball.deleteMany({});
});

describe('ball commentary', () => {
  it('saves a pure templateLine with every ball so commentary is never empty', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const { ball } = await stepMatch(DEMO_MATCH_ID, { runsBat: 4 });
    expect(ball.commentary).toBe(templateLine(ball));
    expect(ball.commentary).toContain('FOUR!');

    const wicketLine = templateLine({
      bowler: 'B Kumar',
      striker: 'A Sharma',
      wicket: true,
    });
    expect(wicketLine).toContain('WICKET!');
  });

  it('skips LLM call when no WS clients are connected', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    await stepMatch(DEMO_MATCH_ID, { runsBat: 1 });
    const generateFn = vi.fn();
    const broadcastCommentary = vi.fn();

    const updated = await enrichOverCommentary({
      matchId: DEMO_MATCH_ID,
      cycle: 1,
      innings: 1,
      over: 1,
      getClientCount: () => 0,
      broadcastCommentary,
      generateFn,
    });

    expect(updated).toBe(0);
    expect(generateFn).not.toHaveBeenCalled();
    expect(broadcastCommentary).not.toHaveBeenCalled();
  });

  it('keeps template on bad JSON or LLM returning null', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const { ball } = await stepMatch(DEMO_MATCH_ID, { runsBat: 2 });
    const broadcastCommentary = vi.fn();

    const updatedBad = await enrichOverCommentary({
      matchId: DEMO_MATCH_ID,
      cycle: 1,
      innings: 1,
      over: 1,
      getClientCount: () => 1,
      broadcastCommentary,
      generateFn: vi.fn().mockResolvedValue('not valid json'),
    });
    expect(updatedBad).toBe(0);
    expect(broadcastCommentary).not.toHaveBeenCalled();

    const saved = await Ball.findOne({ matchId: DEMO_MATCH_ID, seq: ball.seq }).lean();
    expect(saved.commentary).toBe(templateLine(ball));
  });

  it('rejects lines with invented numbers and broadcasts accepted lines', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const r1 = await stepMatch(DEMO_MATCH_ID, { runsBat: 4 });
    const r2 = await stepMatch(DEMO_MATCH_ID, { runsBat: 1 });

    expect(hasInventedNumber('Blazing 145 kmph yorker!', r1.ball)).toBe(true);
    expect(hasInventedNumber('Cracking 4 to the fence!', r1.ball)).toBe(false);

    const generateFn = vi.fn().mockResolvedValue(
      JSON.stringify({
        [r1.ball.seq]: 'A 145 kmph thunderbolt hits the fence for 4!', // invented 145
        [r2.ball.seq]: 'Easy single pushed for 1 run.', // valid
      })
    );
    const broadcastCommentary = vi.fn();

    const updated = await enrichOverCommentary({
      matchId: DEMO_MATCH_ID,
      cycle: 1,
      innings: 1,
      over: 1,
      getClientCount: () => 2,
      broadcastCommentary,
      generateFn,
    });

    expect(generateFn).toHaveBeenCalledTimes(1);
    expect(generateFn.mock.calls[0][1]).toEqual({ timeoutMs: COMMENTARY_TIMEOUT_MS });
    expect(updated).toBe(1);

    const b1 = await Ball.findOne({ matchId: DEMO_MATCH_ID, seq: r1.ball.seq }).lean();
    const b2 = await Ball.findOne({ matchId: DEMO_MATCH_ID, seq: r2.ball.seq }).lean();
    expect(b1.commentary).toBe(templateLine(r1.ball));
    expect(b2.commentary).toBe('Easy single pushed for 1 run.');
    expect(broadcastCommentary).toHaveBeenCalledTimes(1);
    expect(broadcastCommentary).toHaveBeenCalledWith(DEMO_MATCH_ID, {
      seq: r2.ball.seq,
      text: 'Easy single pushed for 1 run.',
    });
  });

  it('does not delay stepMatch or alter lastSentSeq when commentary is pending', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const server = http.createServer(app);
    const hub = createWsHub({ server });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;

    let releaseLlm;
    const llmStarted = new Promise((resolve) => {
      setOverCompleteHandler(({ matchId, cycle, innings, over }) =>
        enrichOverCommentary({
          matchId,
          cycle,
          innings,
          over,
          getClientCount: (id) => hub.getClientCount(id),
          broadcastCommentary: (id, payload) => hub.broadcastCommentary(id, payload),
          generateFn: () => {
            resolve();
            return new Promise((r) => {
              releaseLlm = r;
            });
          },
        })
      );
    });

    try {
      const messages = [];
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${DEMO_MATCH_ID}&since=0`);
      ws.on('message', (d) => messages.push(JSON.parse(d.toString())));
      await new Promise((r) => ws.once('open', r));

      for (let i = 0; i < 5; i++) {
        const res = await stepMatch(DEMO_MATCH_ID, { runsBat: 0 });
        hub.broadcastBall(DEMO_MATCH_ID, res.ball);
      }

      // 6th ball completes the over; stepMatch must return immediately even while LLM hangs
      const sixth = await stepMatch(DEMO_MATCH_ID, { runsBat: 4 });
      hub.broadcastBall(DEMO_MATCH_ID, sixth.ball);
      expect(sixth.ball.seq).toBe(6);

      await llmStarted;
      releaseLlm(JSON.stringify({ 6: 'Crisp boundary for 4 to finish the over.' }));

      await new Promise((r) => setTimeout(r, 80));

      const comm = messages.find((m) => m.type === 'commentary');
      expect(comm).toEqual({
        type: 'commentary',
        seq: 6,
        text: 'Crisp boundary for 4 to finish the over.',
      });

      // Next ball still flows with seq 7 without interference
      const seventh = await stepMatch(DEMO_MATCH_ID, { runsBat: 1 });
      hub.broadcastBall(DEMO_MATCH_ID, seventh.ball);
      await new Promise((r) => setTimeout(r, 50));

      const ballSeqs = messages.filter((m) => m.type === 'ball').map((m) => m.seq);
      expect(ballSeqs).toEqual([1, 2, 3, 4, 5, 6, 7]);

      ws.close();
    } finally {
      releaseLlm?.(null);
      await hub.close();
      await new Promise((r) => server.close(r));
    }
  });
});

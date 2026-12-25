import http from 'node:http';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { Ball } from '../src/models/ball.js';
import { Match } from '../src/models/match.js';
import {
  DEMO_MATCH_ID,
  ensureMatch,
  getBallsSince,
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
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Match.deleteMany({});
  await Ball.deleteMany({});
});

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve(addr.port);
    });
  });
}

function openClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    ws.on('message', (data) => messages.push(JSON.parse(data.toString())));
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', (err) => reject(err));
  });
}

function expectUpgradeRejected(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('unexpected-response', (_req, res) => {
      resolve(res.statusCode);
      res.resume();
    });
    ws.once('open', () => {
      ws.close();
      reject(new Error('Expected upgrade rejection'));
    });
    ws.once('error', reject);
  });
}

async function waitForCount(messages, count, timeoutMs = 3000) {
  const start = Date.now();
  while (messages.length < count) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Timed out waiting for ${count} messages, got ${messages.length}`);
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

describe('stepMatch serialization and /ws hub', () => {
  it('serializes concurrent stepMatch calls per match', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    const results = await Promise.all([
      stepMatch(DEMO_MATCH_ID, { runsBat: 1 }),
      stepMatch(DEMO_MATCH_ID, { runsBat: 2 }),
      stepMatch(DEMO_MATCH_ID, { runsBat: 0 }),
      stepMatch(DEMO_MATCH_ID, { runsBat: 4 }),
      stepMatch(DEMO_MATCH_ID, { runsBat: 1 }),
    ]);

    expect(results.map((r) => r.ball.seq)).toEqual([1, 2, 3, 4, 5]);
    const match = await Match.findById(DEMO_MATCH_ID).lean();
    expect(match.lastSeq).toBe(5);
    expect(match.state.runs).toBe(8);
  });

  it('replays missed balls then flushes live balls with no gap or duplicate', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    await stepMatch(DEMO_MATCH_ID, { runsBat: 1 });
    await stepMatch(DEMO_MATCH_ID, { runsBat: 2 });
    await stepMatch(DEMO_MATCH_ID, { runsBat: 3 });

    let releaseReplay;
    let replayStartedResolve;
    const replayStarted = new Promise((r) => {
      replayStartedResolve = r;
    });
    const replayGate = new Promise((r) => {
      releaseReplay = r;
    });

    const server = http.createServer(app);
    const hub = createWsHub({
      server,
      getBalls: async (matchId, since) => {
        replayStartedResolve();
        await replayGate;
        return getBallsSince(matchId, since);
      },
    });
    const port = await listen(server);

    try {
      const { ws, messages } = await openClient(
        `ws://127.0.0.1:${port}/ws?matchId=${DEMO_MATCH_ID}&since=1`
      );
      await replayStarted;

      // Save and broadcast balls 4 and 5 while replay query is still in flight
      const r4 = await stepMatch(DEMO_MATCH_ID, { runsBat: 4 });
      hub.broadcastBall(DEMO_MATCH_ID, r4.ball);
      const r5 = await stepMatch(DEMO_MATCH_ID, { runsBat: 6 });
      hub.broadcastBall(DEMO_MATCH_ID, r5.ball);

      // Now let replay finish
      releaseReplay();
      await waitForCount(messages, 4);

      expect(messages.map((m) => m.seq)).toEqual([2, 3, 4, 5]);
      for (const msg of messages) {
        expect(msg.type).toBe('ball');
        expect(typeof msg.sentAt).toBe('number');
      }

      ws.close();
    } finally {
      await hub.close();
      await new Promise((r) => server.close(r));
    }
  });

  it('skips duplicate seq in live mode when replay already sent it', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    await stepMatch(DEMO_MATCH_ID, { runsBat: 1 });
    const r2 = await stepMatch(DEMO_MATCH_ID, { runsBat: 2 });

    const server = http.createServer(app);
    const hub = createWsHub({ server });
    const port = await listen(server);

    try {
      const { ws, messages } = await openClient(
        `ws://127.0.0.1:${port}/ws?matchId=${DEMO_MATCH_ID}&since=1`
      );
      await waitForCount(messages, 1);
      expect(messages.map((m) => m.seq)).toEqual([2]);

      // Simulate broadcast firing after client switched to live for the same seq 2
      hub.broadcastBall(DEMO_MATCH_ID, r2.ball);
      const r3 = await stepMatch(DEMO_MATCH_ID, { runsBat: 4 });
      hub.broadcastBall(DEMO_MATCH_ID, r3.ball);
      await waitForCount(messages, 2);

      // Give any stray duplicate a moment to arrive
      await new Promise((r) => setTimeout(r, 30));
      expect(messages.map((m) => m.seq)).toEqual([2, 3]);

      ws.close();
    } finally {
      await hub.close();
      await new Promise((r) => server.close(r));
    }
  });

  it('sends live-only balls when since is omitted', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    await stepMatch(DEMO_MATCH_ID, { runsBat: 1 });
    await stepMatch(DEMO_MATCH_ID, { runsBat: 2 });

    const server = http.createServer(app);
    const hub = createWsHub({ server });
    const port = await listen(server);

    try {
      const { ws, messages } = await openClient(
        `ws://127.0.0.1:${port}/ws?matchId=${DEMO_MATCH_ID}`
      );
      const r3 = await stepMatch(DEMO_MATCH_ID, { runsBat: 4 });
      hub.broadcastBall(DEMO_MATCH_ID, r3.ball);
      await waitForCount(messages, 1);

      expect(messages.map((m) => m.seq)).toEqual([3]);
      expect(messages[0].type).toBe('ball');
      expect(typeof messages[0].sentAt).toBe('number');

      ws.close();
    } finally {
      await hub.close();
      await new Promise((r) => server.close(r));
    }
  });

  it('rejects unknown matchId and bad since parameters', async () => {
    await ensureMatch(DEMO_MATCH_ID);

    const server = http.createServer(app);
    const hub = createWsHub({ server });
    const port = await listen(server);

    try {
      expect(await expectUpgradeRejected(`ws://127.0.0.1:${port}/ws`)).toBe(400);
      expect(
        await expectUpgradeRejected(`ws://127.0.0.1:${port}/ws?matchId=nope`)
      ).toBe(404);
      expect(
        await expectUpgradeRejected(
          `ws://127.0.0.1:${port}/ws?matchId=${DEMO_MATCH_ID}&since=-1`
        )
      ).toBe(400);
      expect(
        await expectUpgradeRejected(
          `ws://127.0.0.1:${port}/ws?matchId=${DEMO_MATCH_ID}&since=abc`
        )
      ).toBe(400);
    } finally {
      await hub.close();
      await new Promise((r) => server.close(r));
    }
  });

  it('terminates unresponsive sockets on heartbeat', async () => {
    await ensureMatch(DEMO_MATCH_ID);

    const server = http.createServer(app);
    const hub = createWsHub({ server, heartbeatMs: 40 });
    const port = await listen(server);

    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${DEMO_MATCH_ID}`, {
        // Ignore server pings to simulate a dead socket
        autoPong: false,
      });

      const closed = new Promise((resolve) => {
        ws.once('close', () => resolve(true));
      });

      expect(await closed).toBe(true);
      await new Promise((r) => setTimeout(r, 20));
      expect(hub.getClientCount(DEMO_MATCH_ID)).toBe(0);
    } finally {
      await hub.close();
      await new Promise((r) => server.close(r));
    }
  });
});

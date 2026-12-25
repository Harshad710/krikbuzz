import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';
import { Ball } from '../src/models/ball.js';
import { Match } from '../src/models/match.js';
import { User } from '../src/models/user.js';
import { seedAdminIfNeeded } from '../src/services/authService.js';
import { DEMO_MATCH_ID, ensureMatch } from '../src/services/matchService.js';

let mongod;

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-jwt-secret-key';
  process.env.ADMIN_EMAIL = 'admin@test.local';
  process.env.ADMIN_PASSWORD = 'admin-password-123';
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await User.init();
  await Ball.init();
}, 30000);

afterAll(async () => {
  delete app.locals.broadcastBall;
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await User.deleteMany({});
  await Match.deleteMany({});
  await Ball.deleteMany({});
  app.locals.broadcastBall = vi.fn();
});

describe('auth and admin simulate contract', () => {
  it('signs up as fan, ignores role, hides passwordHash, rejects duplicate with 409', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: 'Fan@Example.com',
      password: 'password123',
      name: 'Priya',
      role: 'admin',
    });

    expect(res.status).toBe(201);
    expect(res.body.token).toBeTypeOf('string');
    expect(res.body.user.email).toBe('fan@example.com');
    expect(res.body.user.name).toBe('Priya');
    expect(res.body.user.role).toBe('fan');
    expect(res.body.user.passwordHash).toBeUndefined();

    const dup = await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'password123',
      name: 'Priya 2',
    });
    expect(dup.status).toBe(409);
  });

  it('logs in valid user and rejects wrong password with 401', async () => {
    await request(app).post('/api/auth/signup').send({
      email: 'user@example.com',
      password: 'password123',
      name: 'Rahul',
    });

    const bad = await request(app).post('/api/auth/login').send({
      email: 'user@example.com',
      password: 'wrong',
    });
    expect(bad.status).toBe(401);

    const ok = await request(app).post('/api/auth/login').send({
      email: 'user@example.com',
      password: 'password123',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTypeOf('string');
    expect(ok.body.user.email).toBe('user@example.com');
    expect(ok.body.user.passwordHash).toBeUndefined();
  });

  it('enforces 401 without token, 403 for fan, 200 and broadcast for admin on simulate', async () => {
    await ensureMatch(DEMO_MATCH_ID);
    await seedAdminIfNeeded();
    // Second call is a no-op
    expect(await seedAdminIfNeeded()).toBeNull();

    const fanRes = await request(app).post('/api/auth/signup').send({
      email: 'fan2@example.com',
      password: 'password123',
      name: 'Fan Two',
    });
    const fanToken = fanRes.body.token;

    const adminLogin = await request(app).post('/api/auth/login').send({
      email: 'admin@test.local',
      password: 'admin-password-123',
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.role).toBe('admin');
    const adminToken = adminLogin.body.token;

    const noAuth = await request(app).post(`/api/matches/${DEMO_MATCH_ID}/simulate`);
    expect(noAuth.status).toBe(401);

    const fanSim = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/simulate`)
      .set('Authorization', `Bearer ${fanToken}`);
    expect(fanSim.status).toBe(403);

    const adminSim = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ runsBat: 4 });
    expect(adminSim.status).toBe(200);
    expect(adminSim.body.ball.seq).toBe(1);
    expect(adminSim.body.ball.runsBat).toBe(4);
    expect(adminSim.body.score.runs).toBe(4);
    expect(app.locals.broadcastBall).toHaveBeenCalledTimes(1);
    expect(app.locals.broadcastBall).toHaveBeenCalledWith(
      DEMO_MATCH_ID,
      expect.objectContaining({ seq: 1, runsBat: 4 })
    );
  });

  it('rate limits with a sliding window returning 429', () => {
    const limiter = createRateLimiter({ windowMs: 10_000, max: 2, keyFn: () => 'u1' });
    const makeRes = () => {
      const res = {
        statusCode: 200,
        headers: {},
        set(k, v) {
          this.headers[k] = v;
        },
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(body) {
          this.body = body;
          return this;
        },
      };
      return res;
    };

    const next = vi.fn();
    limiter({}, makeRes(), next);
    limiter({}, makeRes(), next);
    expect(next).toHaveBeenCalledTimes(2);

    const blockedRes = makeRes();
    limiter({}, blockedRes, next);
    expect(blockedRes.statusCode).toBe(429);
    expect(next).toHaveBeenCalledTimes(2);
  });
});

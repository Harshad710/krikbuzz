import http from 'node:http';
import app from './app.js';
import { connectDb, disconnectDb } from './db.js';
import { DEMO_MATCH_ID, ensureMatch, setOverCompleteHandler } from './services/matchService.js';
import { seedAdminIfNeeded } from './services/authService.js';
import { enrichOverCommentary } from './services/commentaryService.js';
import { scorePendingPredictions } from './services/predictionService.js';
import { startSimulator } from './sim/simulator.js';
import { createWsHub } from './ws/hub.js';

const PORT = process.env.PORT || 3000;

async function main() {
  if (process.env.NODE_ENV === 'production') {
    const missing = [];
    if (!process.env.MONGODB_URI?.trim()) missing.push('MONGODB_URI');
    if (!process.env.JWT_SECRET?.trim()) missing.push('JWT_SECRET');
    if (missing.length > 0) {
      throw new Error(`Missing required production env vars: ${missing.join(', ')}`);
    }
  }

  await connectDb();
  await seedAdminIfNeeded();
  await ensureMatch(DEMO_MATCH_ID);
  await scorePendingPredictions(DEMO_MATCH_ID);
  const server = http.createServer(app);
  const hub = createWsHub({ server });
  app.locals.broadcastBall = (matchId, ball) => hub.broadcastBall(matchId, ball);
  app.locals.broadcastChat = (matchId, message) => hub.broadcastChat(matchId, message);
  setOverCompleteHandler(({ matchId, cycle, innings, over }) =>
    enrichOverCommentary({
      matchId,
      cycle,
      innings,
      over,
      getClientCount: (id) => hub.getClientCount(id),
      broadcastCommentary: (id, payload) => hub.broadcastCommentary(id, payload),
    })
  );
  const simulator = startSimulator({
    matchId: DEMO_MATCH_ID,
    onBall: (ball) => hub.broadcastBall(DEMO_MATCH_ID, ball),
  });

  server.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });

  async function shutdown() {
    simulator.stop();
    await hub.close();
    server.close();
    await disconnectDb();
    process.exit(0);
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

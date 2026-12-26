import http from 'node:http';
import app from './app.js';
import { connectDb, disconnectDb } from './db.js';
import { DEMO_MATCH_ID, ensureMatch } from './services/matchService.js';
import { seedAdminIfNeeded } from './services/authService.js';
import { scorePendingPredictions } from './services/predictionService.js';
import { startSimulator } from './sim/simulator.js';
import { createWsHub } from './ws/hub.js';

const PORT = process.env.PORT || 3000;

async function main() {
  await connectDb();
  await seedAdminIfNeeded();
  await ensureMatch(DEMO_MATCH_ID);
  await scorePendingPredictions(DEMO_MATCH_ID);
  const server = http.createServer(app);
  const hub = createWsHub({ server });
  app.locals.broadcastBall = (matchId, ball) => hub.broadcastBall(matchId, ball);
  app.locals.broadcastChat = (matchId, message) => hub.broadcastChat(matchId, message);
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

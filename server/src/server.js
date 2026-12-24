import app from './app.js';
import { connectDb, disconnectDb } from './db.js';
import { DEMO_MATCH_ID } from './services/matchService.js';
import { startSimulator } from './sim/simulator.js';

const PORT = process.env.PORT || 3000;

async function main() {
  await connectDb();
  const simulator = startSimulator({ matchId: DEMO_MATCH_ID });

  const server = app.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });

  async function shutdown() {
    simulator.stop();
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

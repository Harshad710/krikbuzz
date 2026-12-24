import { DEMO_MATCH_ID, ensureMatch, stepMatch } from '../services/matchService.js';

export const DEFAULT_INTERVAL_MS = 2500;

export function randomDelivery(rand = Math.random) {
  const r = rand();
  if (r < 0.05) return { extraType: 'wide', extras: 1 };
  if (r < 0.08) return { extraType: 'noball', extras: 1, runsBat: rand() < 0.3 ? 4 : 0 };
  if (r < 0.11) return { extraType: 'bye', extras: 1 };
  if (r < 0.16) return { wicket: true };
  if (r < 0.44) return { runsBat: 0 };
  if (r < 0.72) return { runsBat: 1 };
  if (r < 0.82) return { runsBat: 2 };
  if (r < 0.84) return { runsBat: 3 };
  if (r < 0.94) return { runsBat: 4 };
  return { runsBat: 6 };
}

export function startSimulator({
  matchId = DEMO_MATCH_ID,
  intervalMs = DEFAULT_INTERVAL_MS,
  onBall,
} = {}) {
  let stopped = false;
  let timer = null;

  async function tick() {
    if (stopped) return;
    try {
      const result = await stepMatch(matchId, randomDelivery());
      if (result && onBall) {
        onBall(result.ball);
      }
    } catch (err) {
      console.error('Simulator tick failed:', err.message);
    } finally {
      if (!stopped) {
        timer = setTimeout(tick, intervalMs);
      }
    }
  }

  const ready = ensureMatch(matchId)
    .then(() => {
      if (!stopped) {
        timer = setTimeout(tick, intervalMs);
      }
    })
    .catch((err) => {
      console.error('Simulator startup failed:', err.message);
    });

  return {
    ready,
    stop() {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}

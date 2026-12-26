import {
  BALLS_PER_OVER,
  MAX_OVERS,
  applyDelivery,
  formatOvers,
  newMatchState,
  runRate,
} from '../engine/scoring.js';
import { Ball } from '../models/ball.js';
import { Match } from '../models/match.js';
import { templateLine } from './commentaryService.js';
import { scoreOverPredictions, voidUnplayedOvers } from './predictionService.js';

export const DEMO_MATCH_ID = 'demo';
export const KEEP_CYCLES = 10;

let overCompleteHandler = null;

export function setOverCompleteHandler(fn) {
  overCompleteHandler = fn;
}

export function resolvePredictionCycle(match, nextOver) {
  if (nextOver.innings === 1 && nextOver.over === 1 && match.innings === 2) {
    return match.cycle + 1;
  }
  return match.cycle;
}

export function getNextOver(state) {
  const currentOver = Math.floor(state.legalBalls / BALLS_PER_OVER) + 1;
  if (!state.overStarted && currentOver <= MAX_OVERS) {
    return { innings: state.innings, over: currentOver };
  }
  if (currentOver < MAX_OVERS) {
    return { innings: state.innings, over: currentOver + 1 };
  }
  if (state.innings === 1) {
    return { innings: 2, over: 1 };
  }
  return { innings: 1, over: 1 };
}

export function formatMatch(doc) {
  const state = doc.state;
  const overs = formatOvers(state.legalBalls);
  const rr = runRate(state.runs, state.legalBalls);

  return {
    id: doc._id,
    teams: doc.teams,
    cycle: doc.cycle,
    innings: doc.innings,
    lastSeq: doc.lastSeq,
    state,
    score: {
      runs: state.runs,
      wickets: state.wickets,
      legalBalls: state.legalBalls,
      overs,
      runRate: rr,
    },
    overs,
    runRate: rr,
    nextOver: getNextOver(state),
  };
}

export async function ensureMatch(matchId = DEMO_MATCH_ID) {
  let match = await Match.findById(matchId);

  if (!match) {
    const initial = newMatchState();
    match = await Match.findOneAndUpdate(
      { _id: matchId },
      {
        $setOnInsert: {
          _id: matchId,
          teams: initial.teams,
          cycle: initial.cycle,
          innings: initial.innings,
          lastSeq: 0,
          state: initial,
        },
      },
      { upsert: true, new: true }
    );
  }

  // Recover if one or more balls saved without updating Match state
  const pendingBalls = await Ball.find({
    matchId,
    seq: { $gt: match.lastSeq },
  })
    .sort({ seq: 1 })
    .lean();

  if (pendingBalls.length > 0) {
    let state = match.state;
    let lastSeq = match.lastSeq;
    for (const saved of pendingBalls) {
      ({ state } = applyDelivery(state, {
        extraType: saved.extraType,
        extras: saved.extras,
        runsBat: saved.runsBat,
        wicket: saved.wicket,
      }));
      lastSeq = saved.seq;
    }
    match = await Match.findOneAndUpdate(
      { _id: matchId },
      {
        $set: {
          cycle: state.cycle,
          innings: state.innings,
          lastSeq,
          state,
        },
      },
      { new: true }
    );
  }

  return match;
}

export async function pruneOldCycles(matchId, currentCycle, keepCycles = KEEP_CYCLES) {
  const cutoff = currentCycle - keepCycles;
  if (cutoff <= 0) return 0;
  const result = await Ball.deleteMany({ matchId, cycle: { $lte: cutoff } });
  return result.deletedCount ?? 0;
}

const matchQueues = new Map();

export async function matchExists(matchId) {
  return Boolean(await Match.exists({ _id: matchId }));
}

async function runStepMatch(matchId, delivery) {
  const match = await ensureMatch(matchId);
  const seq = match.lastSeq + 1;
  const { state: nextState, ball } = applyDelivery(match.state, delivery);

  let savedBall;
  try {
    savedBall = await Ball.create({
      matchId,
      seq,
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
      commentary: templateLine(ball),
    });
  } catch (err) {
    if (err?.code === 11000) {
      // Duplicate seq: reload/recover state and let caller continue
      await ensureMatch(matchId);
      return null;
    }
    throw err;
  }

  await Match.updateOne(
    { _id: matchId },
    {
      $set: {
        cycle: nextState.cycle,
        innings: nextState.innings,
        lastSeq: seq,
        state: nextState,
      },
    }
  );

  if (!nextState.overStarted) {
    try {
      await scoreOverPredictions(matchId, ball.cycle, ball.innings, ball.over);
    } catch (err) {
      console.error('Prediction scoring failed:', err.message);
    }
  }

  if (ball.inningsEnded) {
    try {
      await voidUnplayedOvers(matchId, ball.cycle, ball.innings, ball.over);
    } catch (err) {
      console.error('Prediction voiding failed:', err.message);
    }
  }

  // Never await commentary inside the ball queue or delay ball broadcast.
  if ((!nextState.overStarted || ball.inningsEnded) && overCompleteHandler) {
    const info = { matchId, cycle: ball.cycle, innings: ball.innings, over: ball.over };
    Promise.resolve()
      .then(() => overCompleteHandler(info))
      .catch((err) => console.error('Commentary task failed:', err.message));
  }

  if (nextState.cycle > match.cycle) {
    await pruneOldCycles(matchId, nextState.cycle);
  }

  return {
    ball: savedBall.toObject(),
    state: nextState,
    inningsEnded: ball.inningsEnded,
    reason: ball.reason,
  };
}

export function runInMatchQueue(matchId, fn) {
  const prev = matchQueues.get(matchId) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  matchQueues.set(matchId, next);
  return next.finally(() => {
    if (matchQueues.get(matchId) === next) {
      matchQueues.delete(matchId);
    }
  });
}

export function stepMatch(matchId, delivery) {
  return runInMatchQueue(matchId, () => runStepMatch(matchId, delivery));
}

export async function listMatches() {
  const docs = await Match.find({}).sort({ _id: 1 }).lean();
  return docs.map(formatMatch);
}

export async function getBallsSince(matchId, since = 0) {
  const balls = await Ball.find({
    matchId,
    seq: { $gt: since },
  })
    .sort({ seq: 1 })
    .lean();

  return { balls };
}

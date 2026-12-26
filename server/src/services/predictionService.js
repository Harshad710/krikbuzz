import { BALLS_PER_OVER } from '../engine/scoring.js';
import { Ball } from '../models/ball.js';
import { Match } from '../models/match.js';
import { Prediction } from '../models/prediction.js';
import {
  ensureMatch,
  getNextOver,
  resolvePredictionCycle,
  runInMatchQueue,
} from './matchService.js';

export const BUCKETS = ['0-5', '6-10', '11+'];

export function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function calculatePoints(predictedBucket, actualRuns) {
  const predictedIdx = BUCKETS.indexOf(predictedBucket);
  const actualIdx = BUCKETS.indexOf(bucketForRuns(actualRuns));
  if (predictedIdx === -1 || actualIdx === -1) return 0;
  const diff = Math.abs(predictedIdx - actualIdx);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

function isBeforePosition(a, b) {
  if (a.cycle !== b.cycle) return a.cycle < b.cycle;
  if (a.innings !== b.innings) return a.innings < b.innings;
  return a.over < b.over;
}

export async function placePrediction({ matchId, userId, innings, over, bucket }) {
  return runInMatchQueue(matchId, async () => {
    const match = await Match.findById(matchId).lean();
    if (!match) {
      const err = new Error('Match not found');
      err.status = 404;
      throw err;
    }

    const nextOver = getNextOver(match.state);
    if (innings !== nextOver.innings || over !== nextOver.over) {
      const err = new Error('Over is locked or not open for predictions');
      err.status = 409;
      throw err;
    }

    const cycle = resolvePredictionCycle(match, nextOver);

    try {
      const doc = await Prediction.create({
        matchId,
        cycle,
        innings,
        over,
        userId,
        bucket,
        points: null,
      });
      return doc.toObject();
    } catch (err) {
      if (err?.code === 11000) {
        const dup = new Error('Prediction already submitted for this over');
        dup.status = 409;
        throw dup;
      }
      throw err;
    }
  });
}

export async function scoreOverPredictions(matchId, cycle, innings, over) {
  const balls = await Ball.find({ matchId, cycle, innings, over })
    .select('runsBat extras')
    .lean();

  if (balls.length === 0) return 0;

  let totalRuns = 0;
  for (const b of balls) {
    totalRuns += (b.runsBat ?? 0) + (b.extras ?? 0);
  }

  let updated = 0;
  for (const bucket of BUCKETS) {
    const points = calculatePoints(bucket, totalRuns);
    const res = await Prediction.updateMany(
      { matchId, cycle, innings, over, bucket, points: null },
      { $set: { points } }
    );
    updated += res.modifiedCount ?? 0;
  }
  return updated;
}

export async function voidUnplayedOvers(matchId, cycle, innings, lastPlayedOver) {
  const res = await Prediction.updateMany(
    {
      matchId,
      cycle,
      innings,
      over: { $gt: lastPlayedOver },
      points: null,
    },
    { $set: { points: 0 } }
  );
  return res.modifiedCount ?? 0;
}

export async function scorePendingPredictions(matchId) {
  const match = await ensureMatch(matchId);
  const currentPos = {
    cycle: match.cycle,
    innings: match.innings,
    over: Math.floor(match.state.legalBalls / BALLS_PER_OVER) + 1,
  };

  const pendingOvers = await Prediction.aggregate([
    { $match: { matchId, points: null } },
    {
      $group: {
        _id: { cycle: '$cycle', innings: '$innings', over: '$over' },
      },
    },
  ]);

  let scored = 0;
  for (const item of pendingOvers) {
    const { cycle, innings, over } = item._id;
    if (!isBeforePosition({ cycle, innings, over }, currentPos)) continue;

    const ballCount = await Ball.countDocuments({ matchId, cycle, innings, over });
    if (ballCount > 0) {
      scored += await scoreOverPredictions(matchId, cycle, innings, over);
    } else {
      const res = await Prediction.updateMany(
        { matchId, cycle, innings, over, points: null },
        { $set: { points: 0 } }
      );
      scored += res.modifiedCount ?? 0;
    }
  }
  return scored;
}

export async function getLeaderboard(matchId) {
  return Prediction.aggregate([
    { $match: { matchId, points: { $ne: null } } },
    { $group: { _id: '$userId', points: { $sum: '$points' } } },
    { $sort: { points: -1, _id: 1 } },
    {
      $lookup: {
        from: 'users',
        localField: '_id',
        foreignField: '_id',
        as: 'user',
      },
    },
    { $unwind: '$user' },
    {
      $project: {
        _id: 0,
        userId: { $toString: '$_id' },
        name: '$user.name',
        points: 1,
      },
    },
  ]);
}

export async function getUserPredictions(matchId, userId, limit = 20) {
  return Prediction.find({ matchId, userId })
    .sort({ cycle: -1, innings: -1, over: -1 })
    .limit(limit)
    .lean();
}

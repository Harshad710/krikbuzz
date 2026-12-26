import { Ball } from '../models/ball.js';
import { generate } from '../providers/llm.js';

export const COMMENTARY_TIMEOUT_MS = 8000;

export function templateLine(ball) {
  const { bowler, striker, runsBat = 0, extras = 0, extraType = null, wicket = false } = ball;

  if (wicket) {
    return `WICKET! ${bowler} gets ${striker} out.`;
  }
  if (extraType === 'wide') {
    return extras > 1
      ? `${bowler} to ${striker}, ${extras} wides.`
      : `${bowler} to ${striker}, wide ball, ${extras} extra.`;
  }
  if (extraType === 'noball') {
    return runsBat > 0
      ? `${bowler} to ${striker}, no ball and ${runsBat} runs off the bat!`
      : `${bowler} to ${striker}, no ball, ${extras} extra.`;
  }
  if (extraType === 'bye') {
    return `${bowler} to ${striker}, ${extras} bye${extras === 1 ? '' : 's'}.`;
  }
  if (extraType === 'legbye') {
    return `${bowler} to ${striker}, ${extras} leg bye${extras === 1 ? '' : 's'}.`;
  }
  if (runsBat === 6) {
    return `SIX! ${striker} launches ${bowler} over the ropes.`;
  }
  if (runsBat === 4) {
    return `FOUR! ${striker} drives ${bowler} to the boundary.`;
  }
  if (runsBat === 0) {
    return `${bowler} to ${striker}, no run.`;
  }
  return `${bowler} to ${striker}, ${runsBat} run${runsBat === 1 ? '' : 's'}.`;
}

export function extractNumbers(text) {
  return String(text).match(/\d+(?:\.\d+)?/g) ?? [];
}

function allowedNumbersForBall(ball) {
  const allowed = new Set();
  const add = (val) => {
    if (val === null || val === undefined) return;
    const str = String(val);
    allowed.add(str);
    const parts = str.split('.');
    for (const part of parts) {
      if (part) allowed.add(part);
    }
  };

  add(ball.seq);
  add(ball.cycle);
  add(ball.innings);
  add(ball.over);
  add(ball.ballInOver);
  add(ball.runsBat);
  add(ball.extras);
  add((ball.runsBat ?? 0) + (ball.extras ?? 0));
  if (ball.scoreAfter) {
    add(ball.scoreAfter.runs);
    add(ball.scoreAfter.wickets);
    add(ball.scoreAfter.legalBalls);
    add(ball.scoreAfter.overs);
    add(ball.scoreAfter.runRate);
  }
  return allowed;
}

export function hasInventedNumber(line, ball) {
  const allowed = allowedNumbersForBall(ball);
  for (const num of extractNumbers(line)) {
    if (!allowed.has(num)) return true;
  }
  return false;
}

export function parseCommentaryJson(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let cleaned = raw.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  try {
    const parsed = JSON.parse(cleaned);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function buildOverCommentaryPrompt(balls) {
  const data = balls.map((b) => ({
    seq: b.seq,
    over: b.over,
    ballInOver: b.ballInOver,
    striker: b.striker,
    bowler: b.bowler,
    runsBat: b.runsBat,
    extras: b.extras,
    extraType: b.extraType,
    wicket: b.wicket,
    scoreAfter: b.scoreAfter,
  }));

  return [
    'Write concise, lively one-line cricket commentary for each ball in this over.',
    'Use ONLY the facts and numbers provided in the JSON data below. Never invent any numbers, stats, or events.',
    'Return ONLY a valid JSON object mapping each ball seq (as string key) to its commentary string: {"<seq>": "<line>"}.',
    'No markdown, no explanation.',
    JSON.stringify(data),
  ].join('\n');
}

export async function enrichOverCommentary({
  matchId,
  cycle,
  innings,
  over,
  getClientCount,
  broadcastCommentary,
  generateFn = generate,
  timeoutMs = COMMENTARY_TIMEOUT_MS,
}) {
  if (!getClientCount || getClientCount(matchId) <= 0) {
    return 0;
  }

  try {
    const balls = await Ball.find({ matchId, cycle, innings, over })
      .sort({ seq: 1 })
      .lean();

    if (balls.length === 0) return 0;

    const raw = await generateFn(buildOverCommentaryPrompt(balls), { timeoutMs });
    const map = parseCommentaryJson(raw);
    if (!map) return 0;

    let updated = 0;
    for (const ball of balls) {
      const candidate = map[String(ball.seq)];
      if (typeof candidate !== 'string') continue;

      const text = candidate.trim().slice(0, 240);
      if (!text || hasInventedNumber(text, ball)) continue;

      await Ball.updateOne(
        { matchId, seq: ball.seq },
        { $set: { commentary: text } }
      );
      broadcastCommentary?.(matchId, { seq: ball.seq, text });
      updated += 1;
    }

    return updated;
  } catch (err) {
    console.error('Over commentary enrichment failed:', err.message);
    return 0;
  }
}

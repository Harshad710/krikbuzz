export const MAX_OVERS = 20;
export const BALLS_PER_OVER = 6;
export const MAX_LEGAL_BALLS = MAX_OVERS * BALLS_PER_OVER;
export const MAX_WICKETS = 10;

const DEFAULT_TEAMS = [
  {
    name: 'Mumbai Rockets',
    players: [
      'A Sharma',
      'R Verma',
      'V Nair',
      'S Iyer',
      'K Patel',
      'M Khan',
      'D Rao',
      'H Singh',
      'T Das',
      'P Joshi',
      'N Kulkarni',
    ],
    bowlers: ['H Singh', 'T Das', 'P Joshi', 'N Kulkarni', 'M Khan'],
  },
  {
    name: 'Bengaluru Titans',
    players: [
      'J Roy',
      'R Gill',
      'S Menon',
      'A Reddy',
      'L Gupta',
      'B Kumar',
      'C Bhat',
      'E Yadav',
      'F Ahmed',
      'G Chahal',
      'O Mishra',
    ],
    bowlers: ['B Kumar', 'E Yadav', 'F Ahmed', 'G Chahal', 'O Mishra'],
  },
];

export function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

export function runRate(runs, legalBalls) {
  if (legalBalls === 0) return 0;
  return Number(((runs * BALLS_PER_OVER) / legalBalls).toFixed(2));
}

function makeInningsState(teams, cycle, innings, target) {
  const battingTeam = teams[innings === 1 ? 0 : 1];
  const bowlingTeam = teams[innings === 1 ? 1 : 0];
  const striker = battingTeam.players[0];
  const nonStriker = battingTeam.players[1];

  return {
    teams,
    cycle,
    innings,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    target,
    striker,
    nonStriker,
    nextBatterIndex: 2,
    batters: {
      [striker]: { runs: 0, balls: 0, fours: 0, sixes: 0, out: false },
      [nonStriker]: { runs: 0, balls: 0, fours: 0, sixes: 0, out: false },
    },
    bowlerIndex: 0,
    bowler: bowlingTeam.bowlers[0],
    overStarted: false,
  };
}

export function newMatchState({ teams = DEFAULT_TEAMS, cycle = 1 } = {}) {
  return makeInningsState(teams, cycle, 1, null);
}

export function applyDelivery(state, delivery) {
  const extraType = delivery.extraType ?? null;
  const isWide = extraType === 'wide';
  const isNoBall = extraType === 'noball';
  const isBye = extraType === 'bye' || extraType === 'legbye';
  const isLegal = !isWide && !isNoBall;

  const extras =
    delivery.extras !== undefined
      ? delivery.extras
      : isWide || isNoBall
        ? 1
        : 0;
  const runsBat = isWide || isBye ? 0 : (delivery.runsBat ?? 0);
  const wicket = Boolean(delivery.wicket);

  const over = Math.floor(state.legalBalls / BALLS_PER_OVER) + 1;
  const ballInOver = (state.legalBalls % BALLS_PER_OVER) + 1;

  const battingTeam = state.teams[state.innings === 1 ? 0 : 1];
  const bowlingTeam = state.teams[state.innings === 1 ? 1 : 0];

  const totalRuns = runsBat + extras;
  const nextRuns = state.runs + totalRuns;
  const nextLegalBalls = state.legalBalls + (isLegal ? 1 : 0);
  const nextWickets = state.wickets + (wicket ? 1 : 0);

  const batters = {};
  for (const [name, stats] of Object.entries(state.batters)) {
    batters[name] = { ...stats };
  }

  let striker = state.striker;
  let nonStriker = state.nonStriker;
  let nextBatterIndex = state.nextBatterIndex;

  const strikerStats = { ...batters[striker] };
  strikerStats.runs += runsBat;
  if (!isWide) strikerStats.balls += 1;
  if (runsBat === 4) strikerStats.fours += 1;
  if (runsBat === 6) strikerStats.sixes += 1;
  if (wicket) strikerStats.out = true;
  batters[striker] = strikerStats;

  const runsCrossed = isWide
    ? Math.max(0, extras - 1)
    : isNoBall
      ? runsBat
      : runsBat + extras;

  if (wicket && nextWickets < MAX_WICKETS && nextBatterIndex < battingTeam.players.length) {
    const incoming = battingTeam.players[nextBatterIndex];
    nextBatterIndex += 1;
    striker = incoming;
    batters[incoming] = { runs: 0, balls: 0, fours: 0, sixes: 0, out: false };
  } else if (runsCrossed % 2 === 1) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  const allOut = nextWickets >= MAX_WICKETS;
  const oversComplete = nextLegalBalls >= MAX_LEGAL_BALLS;
  const targetReached =
    state.innings === 2 && state.target !== null && nextRuns >= state.target;

  const inningsEnded = allOut || oversComplete || targetReached;
  const reason = targetReached
    ? 'target_reached'
    : allOut
      ? 'all_out'
      : oversComplete
        ? 'overs_complete'
        : null;

  let bowlerIndex = state.bowlerIndex;
  let bowler = state.bowler;

  const overCompleted = isLegal && nextLegalBalls % BALLS_PER_OVER === 0;
  if (!inningsEnded && overCompleted) {
    [striker, nonStriker] = [nonStriker, striker];
    bowlerIndex = (bowlerIndex + 1) % bowlingTeam.bowlers.length;
    bowler = bowlingTeam.bowlers[bowlerIndex];
  }

  const ball = {
    cycle: state.cycle,
    innings: state.innings,
    over,
    ballInOver,
    striker: state.striker,
    bowler: state.bowler,
    runsBat,
    extras,
    extraType,
    wicket,
    scoreAfter: {
      runs: nextRuns,
      wickets: nextWickets,
      legalBalls: nextLegalBalls,
      overs: formatOvers(nextLegalBalls),
      runRate: runRate(nextRuns, nextLegalBalls),
    },
    inningsEnded,
    reason,
  };

  let nextState;
  if (inningsEnded && state.innings === 1) {
    nextState = makeInningsState(state.teams, state.cycle, 2, nextRuns + 1);
  } else if (inningsEnded && state.innings === 2) {
    nextState = makeInningsState(state.teams, state.cycle + 1, 1, null);
  } else {
    nextState = {
      ...state,
      runs: nextRuns,
      wickets: nextWickets,
      legalBalls: nextLegalBalls,
      striker,
      nonStriker,
      nextBatterIndex,
      batters,
      bowlerIndex,
      bowler,
      overStarted: !overCompleted,
    };
  }

  return { state: nextState, ball };
}

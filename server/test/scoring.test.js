import { describe, expect, it } from 'vitest';
import {
  applyDelivery,
  formatOvers,
  newMatchState,
  runRate,
} from '../src/engine/scoring.js';

describe('scoring engine', () => {
  it('creates initial match state without mutating later', () => {
    const start = newMatchState();
    expect(start.cycle).toBe(1);
    expect(start.innings).toBe(1);
    expect(start.runs).toBe(0);
    expect(start.wickets).toBe(0);
    expect(start.legalBalls).toBe(0);
    expect(start.target).toBeNull();
    expect(start.striker).toBe(start.teams[0].players[0]);
    expect(start.nonStriker).toBe(start.teams[0].players[1]);
    expect(start.bowler).toBe(start.teams[1].bowlers[0]);

    const { state: after, ball } = applyDelivery(start, { runsBat: 4 });
    expect(start.runs).toBe(0);
    expect(start.legalBalls).toBe(0);
    expect(after.runs).toBe(4);
    expect(after.legalBalls).toBe(1);
    expect(ball.over).toBe(1);
    expect(ball.ballInOver).toBe(1);
    expect(ball.scoreAfter.overs).toBe('0.1');
    expect(ball.scoreAfter.runRate).toBe(24);
  });

  it('formats overs and computes run rate (0 when legal balls is 0)', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(119)).toBe('19.5');
    expect(runRate(0, 0)).toBe(0);
    expect(runRate(10, 0)).toBe(0);
    expect(runRate(36, 24)).toBe(9);
  });

  it('handles wides as extras and not legal balls', () => {
    const s0 = newMatchState();
    const { state: s1, ball } = applyDelivery(s0, { extraType: 'wide', extras: 1 });
    expect(s1.runs).toBe(1);
    expect(s1.legalBalls).toBe(0);
    expect(s1.batters[s0.striker].balls).toBe(0);
    expect(s1.striker).toBe(s0.striker);
    expect(ball.over).toBe(1);
    expect(ball.ballInOver).toBe(1);
    expect(ball.extras).toBe(1);
    expect(ball.runsBat).toBe(0);
    expect(ball.scoreAfter.runRate).toBe(0);

    // Wide + 1 run rotates strike
    const { state: s2 } = applyDelivery(s1, { extraType: 'wide', extras: 2 });
    expect(s2.runs).toBe(3);
    expect(s2.legalBalls).toBe(0);
    expect(s2.striker).toBe(s0.nonStriker);
  });

  it('handles no-balls with bat runs and not legal balls', () => {
    const s0 = newMatchState();
    const { state: s1, ball } = applyDelivery(s0, {
      extraType: 'noball',
      extras: 1,
      runsBat: 4,
    });
    expect(s1.runs).toBe(5);
    expect(s1.legalBalls).toBe(0);
    expect(s1.batters[s0.striker].runs).toBe(4);
    expect(s1.batters[s0.striker].fours).toBe(1);
    expect(s1.batters[s0.striker].balls).toBe(1);
    expect(s1.overStarted).toBe(true);
    expect(ball.extraType).toBe('noball');
    expect(ball.runsBat).toBe(4);
    expect(ball.extras).toBe(1);

    // Odd runs off a no-ball rotate strike
    const { state: s2 } = applyDelivery(s1, {
      extraType: 'noball',
      extras: 1,
      runsBat: 1,
    });
    expect(s2.runs).toBe(7);
    expect(s2.legalBalls).toBe(0);
    expect(s2.batters[s0.striker].balls).toBe(2);
    expect(s2.striker).toBe(s0.nonStriker);
  });

  it('handles byes as legal balls without crediting batter runs', () => {
    const s0 = newMatchState();
    const { state: s1, ball } = applyDelivery(s0, { extraType: 'bye', extras: 1 });
    expect(s1.runs).toBe(1);
    expect(s1.legalBalls).toBe(1);
    expect(s1.batters[s0.striker].runs).toBe(0);
    expect(s1.batters[s0.striker].balls).toBe(1);
    expect(s1.striker).toBe(s0.nonStriker);
    expect(ball.runsBat).toBe(0);
    expect(ball.extras).toBe(1);
    expect(ball.extraType).toBe('bye');
  });

  it('handles wickets and brings in the next batter', () => {
    const s0 = newMatchState();
    const { state: s1, ball } = applyDelivery(s0, { wicket: true });
    expect(s1.wickets).toBe(1);
    expect(s1.legalBalls).toBe(1);
    expect(s1.batters[s0.striker].out).toBe(true);
    expect(s1.striker).toBe(s0.teams[0].players[2]);
    expect(s1.nonStriker).toBe(s0.nonStriker);
    expect(ball.wicket).toBe(true);
  });

  it('rotates strike on odd runs and keeps strike on even runs', () => {
    const s0 = newMatchState();
    const { state: s1 } = applyDelivery(s0, { runsBat: 1 });
    expect(s1.striker).toBe(s0.nonStriker);
    expect(s1.nonStriker).toBe(s0.striker);

    const { state: s2 } = applyDelivery(s1, { runsBat: 2 });
    expect(s2.striker).toBe(s1.striker);
    expect(s2.nonStriker).toBe(s1.nonStriker);
  });

  it('changes over after 6 legal balls: rotates strike, swaps bowler, increments 1-based over', () => {
    let state = newMatchState();
    const firstStriker = state.striker;
    const firstNonStriker = state.nonStriker;
    const firstBowler = state.bowler;

    let lastBall;
    for (let i = 0; i < 6; i++) {
      ({ state, ball: lastBall } = applyDelivery(state, { runsBat: 0 }));
    }

    expect(lastBall.over).toBe(1);
    expect(lastBall.ballInOver).toBe(6);
    expect(lastBall.scoreAfter.overs).toBe('1.0');
    expect(state.legalBalls).toBe(6);
    expect(state.striker).toBe(firstNonStriker);
    expect(state.nonStriker).toBe(firstStriker);
    expect(state.bowler).not.toBe(firstBowler);

    const { ball: nextOverBall } = applyDelivery(state, { runsBat: 0 });
    expect(nextOverBall.over).toBe(2);
    expect(nextOverBall.ballInOver).toBe(1);
  });

  it('ends innings 1 on all out and switches to innings 2 with target', () => {
    let state = newMatchState();
    ({ state } = applyDelivery(state, { runsBat: 6 }));

    let lastBall;
    for (let i = 0; i < 10; i++) {
      ({ state, ball: lastBall } = applyDelivery(state, { wicket: true }));
    }

    expect(lastBall.inningsEnded).toBe(true);
    expect(lastBall.reason).toBe('all_out');
    expect(lastBall.scoreAfter.runs).toBe(6);
    expect(lastBall.scoreAfter.wickets).toBe(10);

    expect(state.innings).toBe(2);
    expect(state.cycle).toBe(1);
    expect(state.target).toBe(7);
    expect(state.runs).toBe(0);
    expect(state.wickets).toBe(0);
    expect(state.legalBalls).toBe(0);
    expect(state.striker).toBe(state.teams[1].players[0]);
    expect(state.bowler).toBe(state.teams[0].bowlers[0]);
  });

  it('changes innings after 20 overs in innings 1', () => {
    let state = newMatchState();
    let lastBall;
    for (let i = 0; i < 120; i++) {
      ({ state, ball: lastBall } = applyDelivery(state, { runsBat: 1 }));
    }

    expect(lastBall.over).toBe(20);
    expect(lastBall.ballInOver).toBe(6);
    expect(lastBall.inningsEnded).toBe(true);
    expect(lastBall.reason).toBe('overs_complete');
    expect(lastBall.scoreAfter.runs).toBe(120);
    expect(lastBall.scoreAfter.overs).toBe('20.0');

    expect(state.innings).toBe(2);
    expect(state.target).toBe(121);
    expect(state.cycle).toBe(1);
  });

  it('starts a new cycle when target is reached in innings 2', () => {
    let state = newMatchState();
    ({ state } = applyDelivery(state, { runsBat: 4 }));
    for (let i = 0; i < 10; i++) {
      ({ state } = applyDelivery(state, { wicket: true }));
    }
    expect(state.innings).toBe(2);
    expect(state.target).toBe(5);

    const { state: nextCycle, ball } = applyDelivery(state, { runsBat: 6 });
    expect(ball.inningsEnded).toBe(true);
    expect(ball.reason).toBe('target_reached');
    expect(ball.scoreAfter.runs).toBe(6);
    expect(ball.innings).toBe(2);
    expect(ball.cycle).toBe(1);

    expect(nextCycle.cycle).toBe(2);
    expect(nextCycle.innings).toBe(1);
    expect(nextCycle.target).toBeNull();
    expect(nextCycle.runs).toBe(0);
    expect(nextCycle.wickets).toBe(0);
    expect(nextCycle.legalBalls).toBe(0);
    expect(nextCycle.overStarted).toBe(false);
  });

  it('has no dots in player names so they are safe object keys', () => {
    const state = newMatchState();
    for (const team of state.teams) {
      for (const name of [...team.players, ...team.bowlers]) {
        expect(name).not.toContain('.');
      }
    }
  });

  it('tracks overStarted across wides, no-balls, over end, and innings end', () => {
    const s0 = newMatchState();
    expect(s0.overStarted).toBe(false);

    const { state: afterWide } = applyDelivery(s0, { extraType: 'wide', extras: 1 });
    expect(afterWide.overStarted).toBe(true);

    let state = afterWide;
    for (let i = 0; i < 5; i++) {
      ({ state } = applyDelivery(state, { runsBat: 0 }));
      expect(state.overStarted).toBe(true);
    }

    const { state: overDone } = applyDelivery(state, { runsBat: 0 });
    expect(overDone.legalBalls).toBe(6);
    expect(overDone.overStarted).toBe(false);
  });
});

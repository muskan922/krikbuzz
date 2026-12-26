import { describe, expect, it } from 'vitest';
import {
  buildScoreSummary,
  calculateRunRate,
  formatOvers,
  reconcileInningsScorecard,
  type DeliveryLike,
} from '../src/server/services/scoring.js';

describe('scoring utilities', () => {
  it('formats overs strictly from legal balls', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(1)).toBe('0.1');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(14)).toBe('2.2');
  });

  it('calculates run rate using legal balls and guards zero balls', () => {
    expect(calculateRunRate(10, 0)).toBe(0);
    expect(calculateRunRate(12, 6)).toBe(12);
    expect(calculateRunRate(15, 9)).toBe(10);
    expect(calculateRunRate(7, 5)).toBe(8.4);
  });

  it('excludes wides and no-balls from legal balls and overs while reconciling totals', () => {
    const deliveries: DeliveryLike[] = [
      { legalBall: true, runs: 4, extraRuns: 0, extraType: null, wicket: false, batter: 'A', bowler: 'X' },
      { legalBall: false, runs: 0, extraRuns: 1, extraType: 'wide', wicket: false, batter: 'A', bowler: 'X' },
      { legalBall: false, runs: 2, extraRuns: 1, extraType: 'no_ball', wicket: false, batter: 'A', bowler: 'X' },
      { legalBall: true, runs: 0, extraRuns: 0, extraType: null, wicket: true, batter: 'A', bowler: 'X' },
      { legalBall: true, runs: 1, extraRuns: 0, extraType: null, wicket: false, batter: 'B', bowler: 'X' },
    ];

    const scorecard = reconcileInningsScorecard(deliveries);

    // Total runs = 4 + (0+1) + (2+1) + 0 + 1 = 9
    expect(scorecard.score.runs).toBe(9);
    expect(scorecard.score.wickets).toBe(1);
    // Only 3 legal balls were bowled despite 5 delivery rows.
    expect(scorecard.score.legalBalls).toBe(3);
    expect(scorecard.score.overs).toBe('0.3');
    // Run rate = 9 / (3/6) = 18.00
    expect(scorecard.score.runRate).toBe(18);
    expect(scorecard.extras).toBe(2);
    expect(scorecard.wides).toBe(1);
    expect(scorecard.noBalls).toBe(1);
    expect(scorecard.batterRunsTotal).toBe(7);
    expect(scorecard.batterRunsTotal + scorecard.extras).toBe(scorecard.score.runs);
    expect(scorecard.bowlerWicketsTotal).toBe(scorecard.score.wickets);

    // Batter A faced 3 balls (4, no-ball 2, wicket 0) — wide excluded.
    expect(scorecard.batters.A).toMatchObject({
      runs: 6,
      ballsFaced: 3,
      fours: 1,
      out: true,
    });
    expect(scorecard.batters.B).toMatchObject({
      runs: 1,
      ballsFaced: 1,
      out: false,
    });

    // Bowler X conceded all 9 runs (incl. extras) in 3 legal balls.
    expect(scorecard.bowlers.X).toMatchObject({
      legalBalls: 3,
      runsConceded: 9,
      wickets: 1,
      wides: 1,
      noBalls: 1,
    });

    expect(buildScoreSummary(9, 1, 3)).toEqual(scorecard.score);
  });
});

import type { BallEvent, ExtraType, ScoreSummary } from '../../shared/types.js';
import type { BallRecord } from '../db/repositories/types.js';

export interface BatterStats {
  name: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  out: boolean;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
}

export interface ReconciledScorecard {
  score: ScoreSummary;
  extras: number;
  wides: number;
  noBalls: number;
  batterRunsTotal: number;
  bowlerWicketsTotal: number;
  batters: Record<string, BatterStats>;
  bowlers: Record<string, BowlerStats>;
}

export interface DeliveryLike {
  legalBall: boolean;
  runs: number;
  extraRuns: number;
  extraType: ExtraType;
  wicket: boolean;
  batter: string;
  bowler: string;
}

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.trunc(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const ballsInCurrentOver = safeBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function buildScoreSummary(runs: number, wickets: number, legalBalls: number): ScoreSummary {
  return {
    runs,
    wickets,
    overs: formatOvers(legalBalls),
    legalBalls,
    runRate: calculateRunRate(runs, legalBalls),
  };
}

export function toBallEvent(record: BallRecord): BallEvent {
  return {
    type: 'ball',
    seq: record.seq,
    matchId: record.matchId,
    innings: record.innings,
    over: record.overNumber,
    ballInOver: record.ballInOver,
    legalBall: record.legalBall,
    runs: record.runs,
    extraRuns: record.extraRuns,
    extraType: record.extraType,
    wicket: record.wicket,
    batter: record.batter,
    bowler: record.bowler,
    commentary: record.commentary,
    score: buildScoreSummary(record.scoreRuns, record.scoreWickets, record.scoreLegalBalls),
    createdAt: record.createdAt,
  };
}

/**
 * Computes and reconciles an innings scorecard purely from delivery records.
 * - Wides and no-balls never increment legalBalls or overs.
 * - Run rate uses legalBalls only.
 * - Team runs = sum(runs + extraRuns) = batterRunsTotal + extras.
 * - Wickets reconcile across team total and bowler totals.
 */
export function reconcileInningsScorecard(deliveries: readonly DeliveryLike[]): ReconciledScorecard {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  let wides = 0;
  let noBalls = 0;
  let batterRunsTotal = 0;
  let bowlerWicketsTotal = 0;

  const batters: Record<string, BatterStats> = {};
  const bowlers: Record<string, BowlerStats> = {};

  for (const ball of deliveries) {
    const ballTotal = ball.runs + ball.extraRuns;
    runs += ballTotal;
    extras += ball.extraRuns;
    batterRunsTotal += ball.runs;

    if (ball.legalBall) {
      legalBalls += 1;
    }

    if (ball.extraType === 'wide') {
      wides += 1;
    } else if (ball.extraType === 'no_ball') {
      noBalls += 1;
    }

    if (ball.wicket) {
      wickets += 1;
      bowlerWicketsTotal += 1;
    }

    let batter = batters[ball.batter];
    if (!batter) {
      batter = { name: ball.batter, runs: 0, ballsFaced: 0, fours: 0, sixes: 0, out: false };
      batters[ball.batter] = batter;
    }
    batter.runs += ball.runs;
    // Standard cricket rule: wides do not count as balls faced by the batter; no-balls do.
    if (ball.extraType !== 'wide') {
      batter.ballsFaced += 1;
    }
    if (ball.runs === 4) batter.fours += 1;
    if (ball.runs === 6) batter.sixes += 1;
    if (ball.wicket) batter.out = true;

    let bowler = bowlers[ball.bowler];
    if (!bowler) {
      bowler = { name: ball.bowler, legalBalls: 0, runsConceded: 0, wickets: 0, wides: 0, noBalls: 0 };
      bowlers[ball.bowler] = bowler;
    }
    bowler.runsConceded += ballTotal;
    if (ball.legalBall) bowler.legalBalls += 1;
    if (ball.wicket) bowler.wickets += 1;
    if (ball.extraType === 'wide') bowler.wides += 1;
    if (ball.extraType === 'no_ball') bowler.noBalls += 1;
  }

  return {
    score: buildScoreSummary(runs, wickets, legalBalls),
    extras,
    wides,
    noBalls,
    batterRunsTotal,
    bowlerWicketsTotal,
    batters,
    bowlers,
  };
}

export function buildCommentary(input: {
  over: number;
  ballInOver: number;
  runs: number;
  extraRuns: number;
  extraType: ExtraType;
  wicket: boolean;
  batter: string;
  bowler: string;
  dismissalKind?: string;
}): string {
  const ballLabel = `${input.over}.${input.ballInOver}`;

  if (input.extraType === 'wide') {
    return `${ballLabel} ${input.bowler} to ${input.batter}, wide ball, ${input.extraRuns} extra run${input.extraRuns === 1 ? '' : 's'}.`;
  }

  if (input.extraType === 'no_ball') {
    const offBat =
      input.runs === 0
        ? 'no run off the bat'
        : `${input.runs} run${input.runs === 1 ? '' : 's'} off the bat`;
    return `${ballLabel} ${input.bowler} to ${input.batter}, NO BALL! ${offBat} (+${input.extraRuns} extra).`;
  }

  if (input.wicket) {
    const dismissal = input.dismissalKind || 'out';
    return `${ballLabel} ${input.bowler} to ${input.batter}, WICKET! ${input.batter} is ${dismissal}.`;
  }

  if (input.runs === 0) {
    return `${ballLabel} ${input.bowler} to ${input.batter}, dot ball, no run.`;
  }
  if (input.runs === 4) {
    return `${ballLabel} ${input.bowler} to ${input.batter}, FOUR! Cracked cleanly to the boundary.`;
  }
  if (input.runs === 6) {
    return `${ballLabel} ${input.bowler} to ${input.batter}, SIX! Launched high over the ropes.`;
  }

  return `${ballLabel} ${input.bowler} to ${input.batter}, ${input.runs} run${input.runs === 1 ? '' : 's'}.`;
}

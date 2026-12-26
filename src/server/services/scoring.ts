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
  const variant = (input.over * 7 + input.ballInOver * 3 + input.runs + input.extraRuns) % 4;

  if (input.extraType === 'wide') {
    const templates = [
      `${ballLabel} ${input.bowler} to ${input.batter}, wide ball, ${input.extraRuns} extra run.`,
      `${ballLabel} ${input.bowler} to ${input.batter}, drifts wide, ${input.extraRuns} extra added.`,
      `${ballLabel} ${input.bowler} to ${input.batter}, called wide, ${input.extraRuns} extra to be re-bowled.`,
      `${ballLabel} ${input.bowler} to ${input.batter}, down the side for a wide (+${input.extraRuns}).`,
    ];
    return templates[variant];
  }

  if (input.extraType === 'no_ball') {
    const offBat =
      input.runs === 0
        ? 'no run off the bat'
        : `${input.runs} run${input.runs === 1 ? '' : 's'} off the bat`;
    const templates = [
      `${ballLabel} ${input.bowler} to ${input.batter}, NO BALL! ${offBat} (+${input.extraRuns} extra).`,
      `${ballLabel} ${input.bowler} oversteps! NO BALL, ${offBat} and ${input.extraRuns} extra.`,
      `${ballLabel} ${input.bowler} to ${input.batter}, illegal delivery, NO BALL with ${offBat} (+${input.extraRuns}).`,
      `${ballLabel} ${input.bowler} to ${input.batter}, NO BALL called! ${offBat}, ${input.extraRuns} extra run.`,
    ];
    return templates[variant];
  }

  if (input.wicket) {
    const dismissal = input.dismissalKind || 'out';
    const templates = [
      `${ballLabel} ${input.bowler} to ${input.batter}, WICKET! ${input.batter} is ${dismissal}.`,
      `${ballLabel} OUT! ${input.bowler} removes ${input.batter}, ${dismissal}.`,
      `${ballLabel} Breakthrough for ${input.bowler}! ${input.batter} goes, ${dismissal}.`,
      `${ballLabel} ${input.bowler} strikes! WICKET — ${input.batter} is ${dismissal}.`,
    ];
    return templates[variant];
  }

  if (input.runs === 0) {
    const templates = [
      `${ballLabel} ${input.bowler} to ${input.batter}, dot ball, no run.`,
      `${ballLabel} ${input.bowler} to ${input.batter}, defended back, no run.`,
      `${ballLabel} ${input.bowler} to ${input.batter}, tidy delivery, 0 runs.`,
      `${ballLabel} ${input.bowler} keeps it tight to ${input.batter}, dot ball.`,
    ];
    return templates[variant];
  }

  if (input.runs === 4) {
    const templates = [
      `${ballLabel} ${input.bowler} to ${input.batter}, FOUR! Driven cleanly to the rope.`,
      `${ballLabel} ${input.bowler} to ${input.batter}, FOUR runs! Pierces the gap.`,
      `${ballLabel} ${input.bowler} to ${input.batter}, timed away for FOUR.`,
      `${ballLabel} ${input.bowler} to ${input.batter}, boundary! That races away for 4.`,
    ];
    return templates[variant];
  }

  if (input.runs === 6) {
    const templates = [
      `${ballLabel} ${input.bowler} to ${input.batter}, SIX! Cleared the boundary cleanly.`,
      `${ballLabel} ${input.bowler} to ${input.batter}, huge strike for SIX runs.`,
      `${ballLabel} ${input.bowler} to ${input.batter}, launched all the way for 6.`,
      `${ballLabel} ${input.bowler} to ${input.batter}, maximum! SIX off the bat.`,
    ];
    return templates[variant];
  }

  const templates = [
    `${ballLabel} ${input.bowler} to ${input.batter}, ${input.runs} run${input.runs === 1 ? '' : 's'}.`,
    `${ballLabel} ${input.bowler} to ${input.batter}, worked away for ${input.runs}.`,
    `${ballLabel} ${input.bowler} to ${input.batter}, quick running for ${input.runs} run${input.runs === 1 ? '' : 's'}.`,
    `${ballLabel} ${input.bowler} to ${input.batter}, rotates the strike with ${input.runs}.`,
  ];
  return templates[variant];
}

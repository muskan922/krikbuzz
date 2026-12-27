import type { LeaderboardEntry, ScoreSummary } from '../../shared/types.js';
import type { BallRecord, Repositories } from '../db/repositories/types.js';
import { getTeamNamesForInnings } from './ballSimulator.js';
import { formatOvers, reconcileInningsScorecard, type BatterStats, type BowlerStats } from './scoring.js';

export interface TopScorerFact {
  name: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
}

export interface MostBoundariesFact {
  name: string;
  fours: number;
  sixes: number;
  totalBoundaries: number;
}

export interface TopBowlerFact {
  name: string;
  wickets: number;
  runsConceded: number;
  legalBalls: number;
  overs: string;
}

export interface OverFact {
  innings: number;
  over: number;
  displayOver: number;
  runs: number;
  wickets: number;
  ballsCount: number;
}

export interface TargetFact {
  runs: number;
  remaining: number;
  ballsRemaining: number;
  requiredRunRate: number | null;
}

export interface WicketFact {
  seq: number;
  innings: number;
  overLabel: string;
  batter: string;
  bowler: string;
  commentary: string;
}

export interface MatchFacts {
  matchId: string;
  title: string;
  hasBalls: boolean;
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  score: ScoreSummary;
  extras: number;
  wides: number;
  noBalls: number;
  totalFours: number;
  totalSixes: number;
  topScorer: TopScorerFact | null;
  mostBoundaries: MostBoundariesFact | null;
  topBowler: TopBowlerFact | null;
  currentBatter: string | null;
  currentBowler: string | null;
  batters: BatterStats[];
  bowlers: Array<BowlerStats & { overs: string }>;
  lastWicket: WicketFact | null;
  recentWickets: WicketFact[];
  lastBall: {
    seq: number;
    innings: number;
    overLabel: string;
    batter: string;
    bowler: string;
    runs: number;
    extraRuns: number;
    extraType: string | null;
    wicket: boolean;
    commentary: string;
  } | null;
  lastOver: OverFact | null;
  highestOver: OverFact | null;
  leaderboardLeader: LeaderboardEntry | null;
  target: TargetFact | null;
}

export function computeInningsOverFacts(balls: readonly BallRecord[], innings: number): OverFact[] {
  const byOver = new Map<number, OverFact>();
  for (const ball of balls) {
    let over = byOver.get(ball.overNumber);
    if (!over) {
      over = {
        innings,
        over: ball.overNumber,
        displayOver: ball.overNumber + 1,
        runs: 0,
        wickets: 0,
        ballsCount: 0,
      };
      byOver.set(ball.overNumber, over);
    }
    over.runs += ball.runs + ball.extraRuns;
    if (ball.wicket) over.wickets += 1;
    over.ballsCount += 1;
  }
  return [...byOver.values()].sort((a, b) => a.over - b.over);
}

export function computeMatchFacts(
  repos: Repositories,
  matchId: string,
  oversPerInnings: number
): MatchFacts | null {
  const match = repos.matches.findById(matchId);
  if (!match) return null;

  const latest = repos.balls.findLatest(matchId);
  const leaderboard = repos.predictions.getLeaderboard(matchId);
  const leaderboardLeader = leaderboard[0] ?? null;

  const activeInnings = latest ? latest.innings : match.currentInnings;
  const { battingTeam, bowlingTeam } = getTeamNamesForInnings(match, activeInnings);

  if (!latest) {
    return {
      matchId: match.id,
      title: match.title,
      hasBalls: false,
      innings: activeInnings,
      battingTeam,
      bowlingTeam,
      score: { runs: 0, wickets: 0, overs: '0.0', legalBalls: 0, runRate: 0 },
      extras: 0,
      wides: 0,
      noBalls: 0,
      totalFours: 0,
      totalSixes: 0,
      topScorer: null,
      mostBoundaries: null,
      topBowler: null,
      currentBatter: null,
      currentBowler: null,
      batters: [],
      bowlers: [],
      lastWicket: null,
      recentWickets: [],
      lastBall: null,
      lastOver: null,
      highestOver: null,
      leaderboardLeader,
      target: null,
    };
  }

  const inningsBalls = repos.balls.findByInnings(matchId, activeInnings);
  const scorecard = reconcileInningsScorecard(inningsBalls);

  const batters = Object.values(scorecard.batters).sort(
    (a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced || a.name.localeCompare(b.name)
  );
  const totalFours = batters.reduce((sum, b) => sum + b.fours, 0);
  const totalSixes = batters.reduce((sum, b) => sum + b.sixes, 0);

  const bestBatter = batters[0] ?? null;
  const topScorer: TopScorerFact | null = bestBatter
    ? {
        name: bestBatter.name,
        runs: bestBatter.runs,
        ballsFaced: bestBatter.ballsFaced,
        fours: bestBatter.fours,
        sixes: bestBatter.sixes,
      }
    : null;

  const boundaryBatters = batters
    .map((b) => ({
      name: b.name,
      fours: b.fours,
      sixes: b.sixes,
      totalBoundaries: b.fours + b.sixes,
    }))
    .filter((b) => b.totalBoundaries > 0)
    .sort((a, b) => b.totalBoundaries - a.totalBoundaries || b.sixes - a.sixes || a.name.localeCompare(b.name));
  const mostBoundaries = boundaryBatters[0] ?? null;

  const bowlers = Object.values(scorecard.bowlers)
    .sort(
      (a, b) =>
        b.wickets - a.wickets ||
        a.runsConceded - b.runsConceded ||
        b.legalBalls - a.legalBalls ||
        a.name.localeCompare(b.name)
    )
    .map((b) => ({ ...b, overs: formatOvers(b.legalBalls) }));
  const bestBowler = bowlers[0] ?? null;
  const topBowler: TopBowlerFact | null = bestBowler
    ? {
        name: bestBowler.name,
        wickets: bestBowler.wickets,
        runsConceded: bestBowler.runsConceded,
        legalBalls: bestBowler.legalBalls,
        overs: bestBowler.overs,
      }
    : null;

  const wicketFacts: WicketFact[] = inningsBalls
    .filter((ball) => ball.wicket)
    .map((ball) => ({
      seq: ball.seq,
      innings: ball.innings,
      overLabel: `${ball.overNumber}.${ball.ballInOver}`,
      batter: ball.batter,
      bowler: ball.bowler,
      commentary: ball.commentary,
    }));
  const lastWicket = wicketFacts.length > 0 ? wicketFacts[wicketFacts.length - 1] : null;
  const recentWickets = wicketFacts.slice(-3);

  const overs = computeInningsOverFacts(inningsBalls, activeInnings);
  const lastOver = overs.length > 0 ? overs[overs.length - 1] : null;
  const highestOver =
    overs.length > 0
      ? [...overs].sort((a, b) => b.runs - a.runs || b.wickets - a.wickets || a.over - b.over)[0]
      : null;

  // Target exists in an even innings following an odd innings with stored balls.
  let target: TargetFact | null = null;
  if (activeInnings % 2 === 0) {
    const prevBalls = repos.balls.findByInnings(matchId, activeInnings - 1);
    if (prevBalls.length > 0) {
      const prevScore = reconcileInningsScorecard(prevBalls).score;
      const targetRuns = prevScore.runs + 1;
      const remaining = Math.max(0, targetRuns - scorecard.score.runs);
      const ballsRemaining = Math.max(0, oversPerInnings * 6 - scorecard.score.legalBalls);
      const requiredRunRate =
        ballsRemaining > 0 && remaining > 0
          ? Number(((remaining * 6) / ballsRemaining).toFixed(2))
          : remaining === 0
            ? 0
            : null;
      target = { runs: targetRuns, remaining, ballsRemaining, requiredRunRate };
    }
  }

  return {
    matchId: match.id,
    title: match.title,
    hasBalls: true,
    innings: activeInnings,
    battingTeam,
    bowlingTeam,
    score: scorecard.score,
    extras: scorecard.extras,
    wides: scorecard.wides,
    noBalls: scorecard.noBalls,
    totalFours,
    totalSixes,
    topScorer,
    mostBoundaries,
    topBowler,
    currentBatter: latest.batter,
    currentBowler: latest.bowler,
    batters,
    bowlers,
    lastWicket,
    recentWickets,
    lastBall: {
      seq: latest.seq,
      innings: latest.innings,
      overLabel: `${latest.overNumber}.${latest.ballInOver}`,
      batter: latest.batter,
      bowler: latest.bowler,
      runs: latest.runs,
      extraRuns: latest.extraRuns,
      extraType: latest.extraType,
      wicket: latest.wicket,
      commentary: latest.commentary,
    },
    lastOver,
    highestOver,
    leaderboardLeader,
    target,
  };
}

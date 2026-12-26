import crypto from 'node:crypto';
import type { BallEvent, ExtraType, MatchSummary } from '../../shared/types.js';
import type { MatchRecord, Repositories } from '../db/repositories/types.js';
import {
  buildCommentary,
  buildScoreSummary,
  reconcileInningsScorecard,
  toBallEvent,
} from './scoring.js';

export const DEMO_MATCH_ID = 'demo';

export const DEMO_TEAM_A = {
  name: 'Mumbai Strikers',
  squad: [
    'Aarav Sharma',
    'Rohan Verma',
    'Kabir Mehta',
    'Ishaan Nair',
    'Devansh Kulkarni',
    'Siddharth Rao',
    'Vikram Joshi',
    'Kunal Patel',
    'Harsh Deshmukh',
    'Arjun Malhotra',
    'Nikhil Yadav',
  ],
  bowlers: ['Vikram Joshi', 'Kunal Patel', 'Harsh Deshmukh', 'Arjun Malhotra', 'Nikhil Yadav', 'Siddharth Rao'],
};

export const DEMO_TEAM_B = {
  name: 'Bengaluru Royals',
  squad: [
    'Karthik Reddy',
    'Pranav Iyer',
    'Aditya Gowda',
    'Rahul Menon',
    'Varun Shetty',
    'Tanmay Bhat',
    'Surya Krishnan',
    'Deepak Chahar',
    'Manish Rao',
    'Akash Kulkarni',
    'Ritesh Kumar',
  ],
  bowlers: ['Surya Krishnan', 'Deepak Chahar', 'Manish Rao', 'Akash Kulkarni', 'Ritesh Kumar', 'Varun Shetty'],
};

const DISMISSAL_KINDS = ['bowled', 'caught at cover', 'caught behind', 'lbw', 'caught at deep mid-wicket'] as const;

interface DeliveryOutcome {
  legalBall: boolean;
  runs: number;
  extraRuns: number;
  extraType: ExtraType;
  wicket: boolean;
  dismissalKind?: string;
}

interface InningsState {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  battingSquad: readonly string[];
  bowlingRotation: readonly string[];
  striker: string;
  nonStriker: string;
  nextBatterIndex: number;
  bowlerIndex: number;
  scoreRuns: number;
  scoreWickets: number;
  scoreLegalBalls: number;
  inningsOver: boolean;
}

export interface SimulatorOptions {
  intervalMs: number;
  oversPerInnings: number;
  random?: () => number;
  /** Called strictly after each ball is persisted in the database. */
  onBall?: (ball: BallEvent) => void;
}

export class MatchNotFoundError extends Error {
  constructor(matchId: string) {
    super(`Match "${matchId}" was not found.`);
    this.name = 'MatchNotFoundError';
  }
}

function getTeamsForInnings(match: MatchRecord, innings: number): {
  battingTeam: string;
  bowlingTeam: string;
  battingSquad: readonly string[];
  bowlingRotation: readonly string[];
} {
  const isOdd = innings % 2 === 1;
  if (isOdd) {
    return {
      battingTeam: match.teamA,
      bowlingTeam: match.teamB,
      battingSquad: DEMO_TEAM_A.squad,
      bowlingRotation: DEMO_TEAM_B.bowlers,
    };
  }
  return {
    battingTeam: match.teamB,
    bowlingTeam: match.teamA,
    battingSquad: DEMO_TEAM_B.squad,
    bowlingRotation: DEMO_TEAM_A.bowlers,
  };
}

export function getTeamNamesForInnings(match: MatchRecord, innings: number): {
  battingTeam: string;
  bowlingTeam: string;
} {
  const isOdd = innings % 2 === 1;
  return isOdd
    ? { battingTeam: match.teamA, bowlingTeam: match.teamB }
    : { battingTeam: match.teamB, bowlingTeam: match.teamA };
}

function pickDeliveryOutcome(rng: () => number): DeliveryOutcome {
  const roll = rng();

  if (roll < 0.04) {
    return { legalBall: false, runs: 0, extraRuns: 1, extraType: 'wide', wicket: false };
  }
  if (roll < 0.065) {
    const offBatRoll = rng();
    const runs = offBatRoll < 0.45 ? 0 : offBatRoll < 0.7 ? 1 : offBatRoll < 0.85 ? 2 : offBatRoll < 0.95 ? 4 : 6;
    return { legalBall: false, runs, extraRuns: 1, extraType: 'no_ball', wicket: false };
  }
  if (roll < 0.125) {
    const dismissalKind = DISMISSAL_KINDS[Math.floor(rng() * DISMISSAL_KINDS.length)];
    return { legalBall: true, runs: 0, extraRuns: 0, extraType: null, wicket: true, dismissalKind };
  }
  if (roll < 0.40) {
    return { legalBall: true, runs: 0, extraRuns: 0, extraType: null, wicket: false };
  }
  if (roll < 0.70) {
    return { legalBall: true, runs: 1, extraRuns: 0, extraType: null, wicket: false };
  }
  if (roll < 0.82) {
    return { legalBall: true, runs: 2, extraRuns: 0, extraType: null, wicket: false };
  }
  if (roll < 0.85) {
    return { legalBall: true, runs: 3, extraRuns: 0, extraType: null, wicket: false };
  }
  if (roll < 0.95) {
    return { legalBall: true, runs: 4, extraRuns: 0, extraType: null, wicket: false };
  }
  return { legalBall: true, runs: 6, extraRuns: 0, extraType: null, wicket: false };
}

export class BallSimulator {
  private readonly rng: () => number;
  private timer: NodeJS.Timeout | null = null;
  private readonly maxLegalBallsPerInnings: number;

  constructor(
    private readonly repos: Repositories,
    private readonly options: SimulatorOptions
  ) {
    this.rng = options.random ?? Math.random;
    this.maxLegalBallsPerInnings = Math.max(1, options.oversPerInnings) * 6;
  }

  ensureDemoMatch(): MatchRecord {
    const now = new Date().toISOString();
    return this.repos.matches.ensureExists({
      id: DEMO_MATCH_ID,
      title: `${DEMO_TEAM_A.name} vs ${DEMO_TEAM_B.name}`,
      teamA: DEMO_TEAM_A.name,
      teamB: DEMO_TEAM_B.name,
      status: 'live',
      currentInnings: 1,
      createdAt: now,
      updatedAt: now,
    });
  }

  getMatchSummary(match: MatchRecord): MatchSummary {
    const latest = this.repos.balls.findLatest(match.id);
    const activeInnings = latest ? latest.innings : match.currentInnings;
    const score =
      latest && latest.innings === activeInnings
        ? buildScoreSummary(latest.scoreRuns, latest.scoreWickets, latest.scoreLegalBalls)
        : buildScoreSummary(0, 0, 0);
    const { battingTeam, bowlingTeam } = getTeamNamesForInnings(match, activeInnings);
    const inningsState = this.reconstructInningsState(match, activeInnings);
    const currentBowler = inningsState.bowlingRotation[inningsState.bowlerIndex % inningsState.bowlingRotation.length];

    return {
      id: match.id,
      title: match.title,
      teamA: match.teamA,
      teamB: match.teamB,
      status: match.status,
      currentInnings: activeInnings,
      battingTeam,
      bowlingTeam,
      lastSeq: latest ? latest.seq : 0,
      score,
      currentBatters: {
        striker: inningsState.striker,
        nonStriker: inningsState.nonStriker,
      },
      currentBowler,
      createdAt: match.createdAt,
      updatedAt: match.updatedAt,
    };
  }

  start(): void {
    if (this.timer) return;
    this.ensureDemoMatch();

    this.timer = setInterval(() => {
      try {
        this.simulateNextBall(DEMO_MATCH_ID);
      } catch (err) {
        console.error('[simulator] Failed to generate ball:', err);
      }
    }, this.options.intervalMs);

    // Do not prevent graceful process exit.
    this.timer.unref?.();
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  isRunning(): boolean {
    return this.timer !== null;
  }

  simulateNextBall(matchId: string): BallEvent {
    const ballEvent = this.repos.runInTransaction(() => {
      const match = this.repos.matches.findById(matchId);
      if (!match) {
        throw new MatchNotFoundError(matchId);
      }

      const maxSeq = this.repos.balls.getMaxSeq(matchId);
      let state = this.reconstructInningsState(match, match.currentInnings);

      // Roll forward into a new innings if the current innings has completed.
      if (state.inningsOver) {
        const nextInnings = state.innings + 1;
        this.repos.matches.updateCurrentInnings(matchId, nextInnings, new Date().toISOString());
        state = this.createFreshInningsState(match, nextInnings);
      }

      const seq = maxSeq + 1;
      const overNumber = Math.floor(state.scoreLegalBalls / 6);
      const ballInOver = (state.scoreLegalBalls % 6) + 1;
      const batter = state.striker;
      const bowler = state.bowlingRotation[state.bowlerIndex % state.bowlingRotation.length];

      const outcome = pickDeliveryOutcome(this.rng);
      const scoreRuns = state.scoreRuns + outcome.runs + outcome.extraRuns;
      const scoreWickets = state.scoreWickets + (outcome.wicket ? 1 : 0);
      const scoreLegalBalls = state.scoreLegalBalls + (outcome.legalBall ? 1 : 0);
      const createdAt = new Date().toISOString();

      const commentary = buildCommentary({
        over: overNumber,
        ballInOver,
        runs: outcome.runs,
        extraRuns: outcome.extraRuns,
        extraType: outcome.extraType,
        wicket: outcome.wicket,
        batter,
        bowler,
        dismissalKind: outcome.dismissalKind,
      });

      const inserted = this.repos.balls.insert({
        id: crypto.randomUUID(),
        matchId,
        seq,
        innings: state.innings,
        overNumber,
        ballInOver,
        legalBall: outcome.legalBall,
        runs: outcome.runs,
        extraRuns: outcome.extraRuns,
        extraType: outcome.extraType,
        wicket: outcome.wicket,
        batter,
        bowler,
        commentary,
        scoreRuns,
        scoreWickets,
        scoreLegalBalls,
        createdAt,
      });

      this.repos.matches.updateCurrentInnings(matchId, state.innings, createdAt);
      return toBallEvent(inserted);
    });

    // Broadcast strictly AFTER the SQLite transaction commits.
    this.options.onBall?.(ballEvent);
    return ballEvent;
  }

  getOversPerInnings(): number {
    return this.maxLegalBallsPerInnings / 6;
  }

  private createFreshInningsState(match: MatchRecord, innings: number): InningsState {
    const teams = getTeamsForInnings(match, innings);
    return {
      innings,
      battingTeam: teams.battingTeam,
      bowlingTeam: teams.bowlingTeam,
      battingSquad: teams.battingSquad,
      bowlingRotation: teams.bowlingRotation,
      striker: teams.battingSquad[0],
      nonStriker: teams.battingSquad[1],
      nextBatterIndex: 2,
      bowlerIndex: 0,
      scoreRuns: 0,
      scoreWickets: 0,
      scoreLegalBalls: 0,
      inningsOver: false,
    };
  }

  private reconstructInningsState(match: MatchRecord, innings: number): InningsState {
    const balls = this.repos.balls.findByInnings(match.id, innings);
    const state = this.createFreshInningsState(match, innings);
    if (balls.length === 0) return state;

    const scorecard = reconcileInningsScorecard(balls);
    state.scoreRuns = scorecard.score.runs;
    state.scoreWickets = scorecard.score.wickets;
    state.scoreLegalBalls = scorecard.score.legalBalls;

    for (const ball of balls) {
      if (ball.wicket) {
        if (state.nextBatterIndex < state.battingSquad.length) {
          state.striker = state.battingSquad[state.nextBatterIndex];
          state.nextBatterIndex += 1;
        }
      } else if (ball.runs % 2 === 1) {
        const tmp = state.striker;
        state.striker = state.nonStriker;
        state.nonStriker = tmp;
      }

      if (ball.legalBall && ball.scoreLegalBalls % 6 === 0) {
        const tmp = state.striker;
        state.striker = state.nonStriker;
        state.nonStriker = tmp;
        state.bowlerIndex += 1;
      }
    }

    if (state.scoreWickets >= 10 || state.scoreLegalBalls >= this.maxLegalBallsPerInnings) {
      state.inningsOver = true;
    }

    return state;
  }
}

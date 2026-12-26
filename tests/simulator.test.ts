import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type SqliteDatabase } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/migrations.js';
import { createSqliteRepositories } from '../src/server/db/repositories/index.js';
import { BallSimulator, DEMO_MATCH_ID } from '../src/server/services/ballSimulator.js';
import { reconcileInningsScorecard } from '../src/server/services/scoring.js';

function createDeterministicRng(values: number[]): () => number {
  let index = 0;
  return () => {
    const value = values[index % values.length];
    index += 1;
    return value;
  };
}

describe('BallSimulator', () => {
  const dbs: SqliteDatabase[] = [];

  afterEach(() => {
    for (const db of dbs) db.close();
    dbs.length = 0;
  });

  function setup(options: { oversPerInnings?: number; random?: () => number } = {}) {
    const db = openDatabase(':memory:');
    dbs.push(db);
    runMigrations(db);
    const repos = createSqliteRepositories(db);
    const simulator = new BallSimulator(repos, {
      intervalMs: 2500,
      oversPerInnings: options.oversPerInnings ?? 2,
      random: options.random,
    });
    simulator.ensureDemoMatch();
    return { repos, simulator };
  }

  it('creates strictly increasing seq values across deliveries and innings transitions', () => {
    // Always produce a single (roll = 0.5 -> 1 run, legal ball).
    const { repos, simulator } = setup({
      oversPerInnings: 1,
      random: createDeterministicRng([0.5]),
    });

    const events = [];
    for (let i = 0; i < 8; i += 1) {
      events.push(simulator.simulateNextBall(DEMO_MATCH_ID));
    }

    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    // After 6 legal balls (1 over), innings increments from 1 to 2 instead of reusing innings 1.
    expect(events[5].innings).toBe(1);
    expect(events[5].score.overs).toBe('1.0');
    expect(events[6].innings).toBe(2);
    expect(events[6].over).toBe(0);
    expect(events[6].ballInOver).toBe(1);
    expect(events[6].score.runs).toBe(1);

    // Every ball is persisted and reconciles cleanly for each innings.
    const inn1 = repos.balls.findByInnings(DEMO_MATCH_ID, 1);
    const inn2 = repos.balls.findByInnings(DEMO_MATCH_ID, 2);
    expect(inn1).toHaveLength(6);
    expect(inn2).toHaveLength(2);

    const inn1Card = reconcileInningsScorecard(inn1);
    expect(inn1Card.score.runs).toBe(6);
    expect(inn1Card.score.legalBalls).toBe(6);
    expect(inn1Card.score.overs).toBe('1.0');
  });

  it('rotates bowlers after each completed over and brings a new batter after a wicket', () => {
    // 1st ball: dot (0.2), 2nd: wicket (0.10 + dismissal pick 0.0), remaining: dots (0.2)
    const { simulator } = setup({
      oversPerInnings: 3,
      random: createDeterministicRng([0.2, 0.1, 0.0, 0.2, 0.2, 0.2, 0.2, 0.2]),
    });

    const b1 = simulator.simulateNextBall(DEMO_MATCH_ID);
    const b2 = simulator.simulateNextBall(DEMO_MATCH_ID);
    const b3 = simulator.simulateNextBall(DEMO_MATCH_ID);
    const b4 = simulator.simulateNextBall(DEMO_MATCH_ID);
    const b5 = simulator.simulateNextBall(DEMO_MATCH_ID);
    const b6 = simulator.simulateNextBall(DEMO_MATCH_ID);
    const b7 = simulator.simulateNextBall(DEMO_MATCH_ID);

    expect(b2.wicket).toBe(true);
    expect(b3.batter).not.toBe(b2.batter);
    expect(b1.bowler).toBe(b6.bowler);
    expect(b7.bowler).not.toBe(b6.bowler);
  });
});

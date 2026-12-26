import type { BallEvent } from '../../shared/types.js';
import { getOutcomeChip } from './ScoreCard.js';

interface OverGroup {
  key: string;
  innings: number;
  over: number;
  runs: number;
  wickets: number;
  balls: BallEvent[];
}

function groupByOverNewestFirst(balls: BallEvent[]): OverGroup[] {
  const newestFirst = [...balls].reverse().slice(0, 60);
  const groups: OverGroup[] = [];
  const indexByKey = new Map<string, OverGroup>();

  for (const ball of newestFirst) {
    const key = `${ball.innings}-${ball.over}`;
    let group = indexByKey.get(key);
    if (!group) {
      group = {
        key,
        innings: ball.innings,
        over: ball.over,
        runs: 0,
        wickets: 0,
        balls: [],
      };
      indexByKey.set(key, group);
      groups.push(group);
    }
    group.balls.push(ball);
    group.runs += ball.runs + ball.extraRuns;
    if (ball.wicket) group.wickets += 1;
  }

  return groups;
}

interface BallFeedProps {
  balls: BallEvent[];
  loading: boolean;
  latestBallSeq: number | null;
}

export function BallFeed({ balls, loading, latestBallSeq }: BallFeedProps) {
  if (loading && balls.length === 0) {
    return (
      <div className="state-box" role="status">
        Connecting to live ball-by-ball feed...
      </div>
    );
  }

  if (balls.length === 0) {
    return (
      <div className="state-box" role="status">
        No deliveries yet. Waiting for the next ball...
      </div>
    );
  }

  const groups = groupByOverNewestFirst(balls);

  return (
    <div className="over-groups" aria-label="Ball by ball commentary">
      {groups.map((group) => (
        <section key={group.key} className="over-group" aria-label={`Innings ${group.innings}, Over ${group.over + 1}`}>
          <header className="over-header">
            <span className="over-title">
              Inn {group.innings} · Over {group.over + 1}
            </span>
            <span className="over-summary">
              {group.runs} run{group.runs === 1 ? '' : 's'}
              {group.wickets > 0 ? ` · ${group.wickets} wkt${group.wickets === 1 ? '' : 's'}` : ''}
            </span>
          </header>

          <ul className="ball-list">
            {group.balls.map((ball) => {
              const chip = getOutcomeChip(ball);
              const isNew = latestBallSeq !== null && ball.seq === latestBallSeq;
              return (
                <li
                  key={`${ball.matchId}-${ball.seq}`}
                  className={`ball-row ${isNew ? 'ball-row-new' : ''}`}
                >
                  <div className="ball-left">
                    <span className="ball-over">
                      {ball.over}.{ball.ballInOver}
                    </span>
                    <span className={`outcome-chip outcome-${chip.tone}`} aria-label={`Outcome ${chip.label}`}>
                      {chip.label}
                    </span>
                  </div>

                  <div className="ball-body">
                    <p className="ball-commentary">{ball.commentary}</p>
                    <p className="ball-meta-line">
                      <span>
                        {ball.bowler} → {ball.batter}
                        {ball.extraType === 'no_ball' && ball.runs > 0 ? ` (+${ball.runs} bat)` : ''}
                      </span>
                      <span className="ball-score-inline">
                        {ball.score.runs}/{ball.score.wickets} ({ball.score.overs}) · #{ball.seq}
                      </span>
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

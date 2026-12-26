import type { BallEvent } from '../../shared/types.js';

function getOutcomeBadge(ball: BallEvent): { label: string; tone: string } {
  if (ball.wicket) return { label: 'W', tone: 'wicket' };
  if (ball.extraType === 'wide') return { label: 'WD', tone: 'extra' };
  if (ball.extraType === 'no_ball') {
    return { label: ball.runs > 0 ? `NB+${ball.runs}` : 'NB', tone: 'extra' };
  }
  if (ball.runs === 6) return { label: '6', tone: 'six' };
  if (ball.runs === 4) return { label: '4', tone: 'four' };
  if (ball.runs === 0) return { label: '0', tone: 'dot' };
  return { label: String(ball.runs), tone: 'run' };
}

interface BallFeedProps {
  balls: BallEvent[];
  loading: boolean;
}

export function BallFeed({ balls, loading }: BallFeedProps) {
  if (loading && balls.length === 0) {
    return (
      <div className="state-box" role="status">
        Loading deliveries...
      </div>
    );
  }

  if (balls.length === 0) {
    return (
      <div className="state-box" role="status">
        Waiting for the first ball of the demo match...
      </div>
    );
  }

  const latestFirst = [...balls].reverse().slice(0, 24);

  return (
    <ul className="ball-feed" aria-label="Latest deliveries">
      {latestFirst.map((ball) => {
        const badge = getOutcomeBadge(ball);
        return (
          <li key={`${ball.matchId}-${ball.seq}`} className="ball-row">
            <div className="ball-meta">
              <span className="ball-over">
                {ball.over}.{ball.ballInOver}
              </span>
              <span className="ball-innings">INN {ball.innings}</span>
              <span className={`outcome-badge outcome-${badge.tone}`}>{badge.label}</span>
            </div>
            <div className="ball-body">
              <p className="ball-commentary">{ball.commentary}</p>
              <p className="ball-sub">
                <span>
                  {ball.bowler} → {ball.batter}
                </span>
                <span className="ball-score">
                  Score {ball.score.runs}/{ball.score.wickets} ({ball.score.overs}) · #{ball.seq}
                </span>
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

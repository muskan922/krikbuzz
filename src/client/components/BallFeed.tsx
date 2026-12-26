import { memo } from 'react';
import type { BallEvent } from '../../shared/types.js';
import { BallChip } from './BallChip.js';
import { EmptyState, FeedSkeleton } from './SkeletonCard.js';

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

const BallFeedItem = memo(function BallFeedItem({
  ball,
  isNew,
}: {
  ball: BallEvent;
  isNew: boolean;
}) {
  const emphasis = ball.wicket
    ? 'ball-row-wicket'
    : ball.runs === 6
      ? 'ball-row-six'
      : ball.runs === 4
        ? 'ball-row-four'
        : '';

  return (
    <li className={`ball-row ${emphasis} ${isNew ? 'ball-row-new' : ''}`}>
      <div className="ball-left">
        <span className="ball-over">
          {ball.over}.{ball.ballInOver}
        </span>
        <BallChip ball={ball} pop={isNew} />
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
});

interface BallFeedProps {
  balls: BallEvent[];
  loading: boolean;
  latestBallSeq: number | null;
}

export function BallFeed({ balls, loading, latestBallSeq }: BallFeedProps) {
  if (loading && balls.length === 0) {
    return <FeedSkeleton />;
  }

  if (balls.length === 0) {
    return (
      <EmptyState
        title="No deliveries yet"
        description="Waiting for the next ball to arrive from the live stadium feed."
      />
    );
  }

  const groups = groupByOverNewestFirst(balls);

  return (
    <div className="over-groups" aria-label="Ball by ball commentary">
      {groups.map((group) => (
        <section
          key={group.key}
          className="over-group"
          aria-label={`Innings ${group.innings}, Over ${group.over + 1}`}
        >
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
            {group.balls.map((ball) => (
              <BallFeedItem
                key={`${ball.matchId}-${ball.seq}`}
                ball={ball}
                isNew={latestBallSeq !== null && ball.seq === latestBallSeq}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

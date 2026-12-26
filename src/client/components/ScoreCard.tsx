import type { BallEvent, MatchSummary } from '../../shared/types.js';

interface ScoreCardProps {
  match: MatchSummary;
  latestBall: BallEvent | null;
}

export function ScoreCard({ match, latestBall }: ScoreCardProps) {
  const score = latestBall ? latestBall.score : match.score;
  const activeInnings = latestBall ? latestBall.innings : match.currentInnings;
  const battingTeam = activeInnings % 2 === 1 ? match.teamA : match.teamB;
  const bowlingTeam = activeInnings % 2 === 1 ? match.teamB : match.teamA;

  return (
    <section className="scorecard" aria-label="Live score">
      <div className="scorecard-top">
        <div>
          <p className="eyebrow">
            {match.id.toUpperCase()} · INNINGS {activeInnings}
          </p>
          <h2 className="match-title">{match.title}</h2>
        </div>
        <span className={`status-pill status-${match.status}`}>
          <span className="status-dot" aria-hidden="true" />
          {match.status.toUpperCase()}
        </span>
      </div>

      <div className="score-main">
        <div>
          <p className="batting-team">{battingTeam}</p>
          <p className="score-value">
            {score.runs}
            <span className="score-sep">/</span>
            {score.wickets}
          </p>
          <p className="score-detail">
            {score.overs} ov · CRR {score.runRate.toFixed(2)} · vs {bowlingTeam}
          </p>
        </div>

        {latestBall && (
          <div className="last-ball-box">
            <span className="last-ball-label">Last Ball</span>
            <p className="last-ball-players">
              {latestBall.bowler} to {latestBall.batter}
            </p>
            <p className="last-ball-text">{latestBall.commentary}</p>
          </div>
        )}
      </div>
    </section>
  );
}

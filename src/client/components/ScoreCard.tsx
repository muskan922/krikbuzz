import type { BallEvent, MatchSummary } from '../../shared/types.js';

export function getOutcomeChip(ball: BallEvent): { label: string; tone: string } {
  if (ball.wicket) return { label: 'W', tone: 'wicket' };
  if (ball.extraType === 'wide') return { label: 'WD', tone: 'extra' };
  if (ball.extraType === 'no_ball') return { label: 'NB', tone: 'extra' };
  if (ball.runs === 6) return { label: '6', tone: 'six' };
  if (ball.runs === 4) return { label: '4', tone: 'four' };
  if (ball.runs === 0) return { label: '0', tone: 'dot' };
  return { label: String(ball.runs), tone: 'run' };
}

interface ScoreCardProps {
  match: MatchSummary;
  latestBall: BallEvent | null;
  isAdmin: boolean;
  simulating: boolean;
  simError: string | null;
  onSimulateBall: () => void;
}

export function ScoreCard({
  match,
  latestBall,
  isAdmin,
  simulating,
  simError,
  onSimulateBall,
}: ScoreCardProps) {
  const score = latestBall ? latestBall.score : match.score;
  const activeInnings = latestBall ? latestBall.innings : match.currentInnings;
  const battingTeam = activeInnings % 2 === 1 ? match.teamA : match.teamB;
  const bowlingTeam = activeInnings % 2 === 1 ? match.teamB : match.teamA;

  const striker = match.currentBatters?.striker ?? latestBall?.batter ?? null;
  const nonStriker = match.currentBatters?.nonStriker ?? null;
  const bowler = match.currentBowler ?? latestBall?.bowler ?? null;
  const lastChip = latestBall ? getOutcomeChip(latestBall) : null;

  return (
    <section className="scorecard" aria-label="Live scoreboard">
      <div className="scorecard-top">
        <div>
          <p className="eyebrow">
            {match.teamA} vs {match.teamB} · Innings {activeInnings}
          </p>
          <h2 className="match-title">{battingTeam} Batting</h2>
        </div>

        <span className={`match-status match-status-${match.status}`}>{match.status}</span>
      </div>

      <div className="score-grid">
        <div className="score-primary" aria-live="polite" aria-atomic="true">
          <p className="score-value">
            {score.runs}
            <span className="score-sep">/</span>
            {score.wickets}
          </p>
          <div className="score-metrics">
            <span>
              <strong>{score.overs}</strong> overs
            </span>
            <span className="metric-sep" aria-hidden="true">
              •
            </span>
            <span>
              CRR <strong>{score.runRate.toFixed(2)}</strong>
            </span>
            <span className="metric-sep" aria-hidden="true">
              •
            </span>
            <span>vs {bowlingTeam}</span>
          </div>
        </div>

        {latestBall && lastChip && (
          <div className="last-ball-card">
            <div className="last-ball-head">
              <span className="last-ball-label">Last Ball · {latestBall.over}.{latestBall.ballInOver}</span>
              <span className={`outcome-chip outcome-${lastChip.tone}`}>{lastChip.label}</span>
            </div>
            <p className="last-ball-commentary">{latestBall.commentary}</p>
          </div>
        )}
      </div>

      <div className="crease-bar">
        <div className="crease-item">
          <span className="crease-label">Batters</span>
          <span className="crease-value">
            {striker ? `${striker}*` : '—'}
            {nonStriker && nonStriker !== striker ? `, ${nonStriker}` : ''}
          </span>
        </div>

        <div className="crease-item">
          <span className="crease-label">Bowler</span>
          <span className="crease-value">{bowler ?? '—'}</span>
        </div>
      </div>

      {isAdmin && (
        <div className="admin-controls">
          <button
            type="button"
            className="btn btn-accent"
            onClick={onSimulateBall}
            disabled={simulating}
          >
            {simulating ? 'Simulating...' : 'Simulate next ball'}
          </button>
          {simError && (
            <span className="sim-error" role="alert">
              {simError}
            </span>
          )}
        </div>
      )}
    </section>
  );
}

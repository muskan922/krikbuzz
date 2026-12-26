import { useEffect, useState } from 'react';
import type { BallEvent, MatchSummary } from '../../shared/types.js';
import { BallChip, getOutcomeChipData } from './BallChip.js';
import { PlayIcon } from './Icons.js';
import { OverProgress } from './OverProgress.js';

// Export kept for backwards compatibility with any caller importing getOutcomeChip.
export { getOutcomeChipData as getOutcomeChip };

interface ScoreCardProps {
  match: MatchSummary;
  balls: BallEvent[];
  latestBall: BallEvent | null;
  latestBallSeq: number | null;
  isAdmin: boolean;
  simulating: boolean;
  simError: string | null;
  onSimulateBall: () => void;
}

export function ScoreCard({
  match,
  balls,
  latestBall,
  latestBallSeq,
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

  const [flashClass, setFlashClass] = useState<string>('');

  useEffect(() => {
    if (!latestBall || latestBallSeq === null || latestBall.seq !== latestBallSeq) return;
    let nextClass = '';
    if (latestBall.wicket) nextClass = 'scorecard-flash-wicket';
    else if (latestBall.runs === 6) nextClass = 'scorecard-flash-six';
    else if (latestBall.runs === 4) nextClass = 'scorecard-flash-four';

    if (!nextClass) return;
    setFlashClass(nextClass);
    const timer = window.setTimeout(() => setFlashClass(''), 950);
    return () => window.clearTimeout(timer);
  }, [latestBall, latestBallSeq]);

  return (
    <section className={`scorecard ${flashClass}`} aria-label="Live scoreboard">
      <div className="scorecard-top">
        <div className="match-heading">
          <p className="eyebrow">
            {match.teamA} vs {match.teamB} · Inn {activeInnings}
          </p>
          <h2 className="match-title">{battingTeam}</h2>
        </div>

        <span className={`match-status match-status-${match.status}`}>
          <span className="status-dot status-dot-pulse" aria-hidden="true" />
          {match.status}
        </span>
      </div>

      <div className="score-grid">
        <div className="score-primary" aria-live="polite" aria-atomic="true">
          <p className="score-value">
            <span key={`r-${score.runs}`} className="score-num score-flip">
              {score.runs}
            </span>
            <span className="score-sep">/</span>
            <span key={`w-${score.wickets}`} className="score-num score-flip">
              {score.wickets}
            </span>
          </p>
          <div className="score-metrics">
            <span className="metric-pill">
              <strong>{score.overs}</strong> ov
            </span>
            <span className="metric-pill" key={`crr-${score.runRate}`}>
              CRR <strong className="crr-value">{score.runRate.toFixed(2)}</strong>
            </span>
            <span className="metric-vs">vs {bowlingTeam}</span>
          </div>
        </div>

        {latestBall && (
          <div key={`lb-${latestBall.seq}`} className="last-ball-card card-pop-in">
            <div className="last-ball-head">
              <span className="last-ball-label">
                Last · {latestBall.over}.{latestBall.ballInOver}
              </span>
              <BallChip ball={latestBall} pop={latestBallSeq === latestBall.seq} size="sm" />
            </div>
            <p className="last-ball-commentary">{latestBall.commentary}</p>
          </div>
        )}
      </div>

      <OverProgress balls={balls} innings={activeInnings} legalBallsInInnings={score.legalBalls} />

      <div className="crease-bar">
        <div className="crease-item" key={`bat-${striker ?? 'none'}-${nonStriker ?? 'none'}`}>
          <span className="crease-label">Batters</span>
          <span className="crease-value crease-fade">
            {striker ? `${striker}*` : '—'}
            {nonStriker && nonStriker !== striker ? ` · ${nonStriker}` : ''}
          </span>
        </div>

        <div className="crease-item" key={`bowl-${bowler ?? 'none'}`}>
          <span className="crease-label">Bowler</span>
          <span className="crease-value crease-fade">{bowler ?? '—'}</span>
        </div>
      </div>

      {isAdmin && (
        <div className="admin-controls">
          <button
            type="button"
            className="btn btn-accent touch-target"
            onClick={onSimulateBall}
            disabled={simulating}
          >
            <PlayIcon width={15} height={15} />
            {simulating ? 'Simulating…' : 'Simulate next ball'}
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

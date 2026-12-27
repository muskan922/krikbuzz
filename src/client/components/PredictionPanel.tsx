import { useEffect, useRef, useState } from 'react';
import {
  PREDICTION_BUCKETS,
  type AuthResponse,
  type BallEvent,
  type PredictionBucket,
  type PredictionDto,
  type PredictionTarget,
} from '../../shared/types.js';
import { HttpError, submitPrediction } from '../api.js';
import { CheckIcon, LockIcon, TargetIcon } from './Icons.js';

interface PredictionPanelProps {
  matchId: string;
  auth: AuthResponse | null;
  latestBall: BallEvent | null;
  nextTarget: PredictionTarget | null;
  predictions: PredictionDto[];
  onPredictionSubmitted: (prediction: PredictionDto) => void;
  onUnauthorized?: () => void;
}

export function PredictionPanel({
  matchId,
  auth,
  latestBall,
  nextTarget,
  predictions,
  onPredictionSubmitted,
  onUnauthorized,
}: PredictionPanelProps) {
  const [submitting, setSubmitting] = useState(false);
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [pointsBurst, setPointsBurst] = useState<{ id: string; points: number } | null>(null);
  const lastScoredIdRef = useRef<string | null>(null);

  const currentOverLabel = latestBall
    ? `Inn ${latestBall.innings} · ${latestBall.over}.${latestBall.ballInOver}`
    : 'Pre-match';

  const legalInCurrentOver = latestBall ? latestBall.score.legalBalls % 6 : 0;
  const ballsLeftUntilNextOver = latestBall ? (legalInCurrentOver === 0 ? 0 : 6 - legalInCurrentOver) : 6;
  const lockProgressPct = latestBall ? ((6 - ballsLeftUntilNextOver) / 6) * 100 : 0;

  const existingForTarget = nextTarget
    ? predictions.find((p) => p.innings === nextTarget.innings && p.over === nextTarget.over)
    : undefined;

  const isLocked = !nextTarget || nextTarget.locked;
  const recentScored = predictions.filter((p) => p.status === 'scored').slice(0, 3);
  const newestScored = recentScored[0];

  useEffect(() => {
    if (!newestScored) return;
    if (lastScoredIdRef.current === null) {
      lastScoredIdRef.current = newestScored.id;
      return;
    }
    if (lastScoredIdRef.current !== newestScored.id) {
      lastScoredIdRef.current = newestScored.id;
      if ((newestScored.points ?? 0) > 0) {
        setPointsBurst({ id: newestScored.id, points: newestScored.points ?? 0 });
        const timer = window.setTimeout(() => setPointsBurst(null), 1800);
        return () => window.clearTimeout(timer);
      }
    }
  }, [newestScored]);

  useEffect(() => {
    setSelectedBucket(null);
    setSuccessMsg(null);
    setError(null);
  }, [nextTarget?.innings, nextTarget?.over]);

  const handlePredict = async (bucket: PredictionBucket) => {
    if (!auth || !nextTarget || isLocked || existingForTarget) return;
    setSelectedBucket(bucket);
    setSubmitting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const created = await submitPrediction(matchId, auth.token, {
        innings: nextTarget.innings,
        over: nextTarget.over,
        bucket,
      });
      onPredictionSubmitted(created);
      setSuccessMsg(`Pick locked: ${bucket} runs for Inn ${created.innings}, Ov ${created.over + 1}.`);
    } catch (err) {
      setSelectedBucket(null);
      setErrorTick((t) => t + 1);
      if (err instanceof HttpError && err.status === 401) {
        onUnauthorized?.();
        setError('Your session expired. Please log in again.');
      } else {
        setError(err instanceof Error ? err.message : 'Could not submit prediction.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="panel prediction-panel" aria-label="Over predictions">
      <div className="panel-header">
        <h2 className="panel-title-icon">
          <TargetIcon width={16} height={16} className="icon-gold" />
          Over Prediction
        </h2>
        <span className={`pred-state-pill ${isLocked ? 'pred-locked' : 'pred-open'}`}>
          {isLocked ? (
            <>
              <LockIcon width={11} height={11} /> Locked
            </>
          ) : (
            'Open'
          )}
        </span>
      </div>

      {pointsBurst && (
        <div
          key={pointsBurst.id}
          className={`points-burst ${pointsBurst.points === 10 ? 'burst-exact' : 'burst-adj'}`}
          role="status"
          aria-live="polite"
        >
          +{pointsBurst.points} pts{pointsBurst.points === 10 ? ' · Exact hit!' : ' · Adjacent!'}
        </div>
      )}

      <div className="pred-top-info">
        <p className="pred-meta">
          Now: <strong>{currentOverLabel}</strong>
          {nextTarget && (
            <>
              {' '}
              · Predict: <strong>Inn {nextTarget.innings}, Ov {nextTarget.over + 1}</strong>
            </>
          )}
        </p>
        <div className="lock-progress-wrap" aria-label={`${ballsLeftUntilNextOver} balls until lock`}>
          <div className="lock-progress-track">
            <div
              className="lock-progress-fill"
              style={{ transform: `scaleX(${Math.max(0.06, lockProgressPct / 100)})` }}
            />
          </div>
          <span className="lock-progress-text">
            {ballsLeftUntilNextOver === 0
              ? 'Next ball locks!'
              : `${ballsLeftUntilNextOver} ball${ballsLeftUntilNextOver === 1 ? '' : 's'} to lock`}
          </span>
        </div>
      </div>

      {!auth ? (
        <div className="guest-prompt">
          Log in or sign up to predict runs in the next over (<strong>10 pts</strong> exact ·{' '}
          <strong>3 pts</strong> adjacent).
        </div>
      ) : existingForTarget ? (
        <div
          className={`pred-submitted ${
            existingForTarget.status === 'scored'
              ? existingForTarget.points === 10
                ? 'pred-result-exact'
                : existingForTarget.points === 3
                  ? 'pred-result-adj'
                  : 'pred-result-miss'
              : ''
          }`}
          role="status"
        >
          <div className="pred-submitted-head">
            <span className="pred-check-badge">
              <CheckIcon width={13} height={13} />
              Pick locked
            </span>
            <strong className="pred-picked-val">{existingForTarget.bucket} runs</strong>
          </div>
          <span className="pred-subtext">
            Inn {existingForTarget.innings}, Ov {existingForTarget.over + 1} ·{' '}
            {existingForTarget.status === 'scored'
              ? `Actual: ${existingForTarget.actualRuns} runs · +${existingForTarget.points ?? 0} pts`
              : 'Scores automatically when the over completes'}
          </span>
        </div>
      ) : (
        <div className="bucket-grid" role="group" aria-label="Select run bucket for next over">
          {PREDICTION_BUCKETS.map((bucket) => {
            const isSelected = selectedBucket === bucket;
            return (
              <button
                key={bucket}
                type="button"
                className={`bucket-btn touch-target ${isSelected ? 'bucket-selected' : ''}`}
                disabled={submitting || isLocked}
                aria-pressed={isSelected}
                onClick={() => void handlePredict(bucket)}
              >
                <span className="bucket-value">
                  {isSelected && <CheckIcon width={14} height={14} />}
                  {bucket}
                </span>
                <span className="bucket-label">runs</span>
              </button>
            );
          })}
        </div>
      )}

      {successMsg && (
        <p className="form-success" role="status">
          {successMsg}
        </p>
      )}
      {error && (
        <p key={errorTick} className="form-error shake-once" role="alert">
          {error}
        </p>
      )}

      {recentScored.length > 0 && (
        <div className="recent-preds">
          <h3 className="mini-heading">Recent Results</h3>
          <ul className="recent-preds-list">
            {recentScored.map((pred) => (
              <li key={pred.id} className="recent-pred-row">
                <span>
                  Inn {pred.innings} · Ov {pred.over + 1} ({pred.bucket})
                </span>
                <span className="pred-actual">Act {pred.actualRuns}</span>
                <strong className={`pts-pill pts-${pred.points ?? 0}`}>+{pred.points ?? 0}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
